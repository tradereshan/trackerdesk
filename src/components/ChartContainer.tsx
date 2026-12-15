import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AnalyzeResult,
  Candle,
  CandlePatternGroupId,
  ExtraStats,
  ForexCalendarEvent,
  MajorLevelAnalysisResult,
  OrderBookGrouped,
  Pattern,
  SessionDef,
  SimPrefillTarget,
  SmcData,
  SymbolSource,
} from '../types';
import { useAppData } from '../contexts/AppDataContext';
import {
  resolveMinLotSize,
  deriveBidAskQuote,
  formatLotQty,
  formatSignedUsd,
  computeSimTradeMtm,
  computeNetSymbolPosition,
  formatNetPositionLineParts,
  formatQuickTradeLineTitle,
  matchesChartSymbol,
  priceDecimalsFor,
  resolveTradeLotSize,
  computeTpSlPrices,
  QUICK_TRADE_LEV_OPTIONS,
  QUICK_TRADE_LOT_MULTS,
  DEFAULT_TAKER_FEE_PCT,
} from '../utils/quickTrade';
import {
  PaneId,
  PaneIndicators,
  PriceIndicatorLines,
  heikin,
  paneSpec,
} from '../utils/indicators';
import { MAX_STUDY_PANES } from './Toolbar';
import {
  CANDLE_PATTERN_GROUPS,
  DEF,
  buildLevelVirtualTradePlan,
  candleOverlayLabel,
  candlePatternGroup,
  computeSessionRanges,
  patternCategory,
  projectionLevels,
} from '../utils/patterns';
import {
  INDIA_TZ,
  MON,
  clamp,
  fmtT,
  fp,
  fv,
  istStamp,
  pad2,
  readStorageJson,
  timeParts,
  writeStorageJson,
} from '../utils/format';
import { ASSETS, YF_NAMES, YF_TF, assetOf, lbl } from '../services/symbols';
import { loadKlines } from '../services/marketApi';
import * as LWC from 'lightweight-charts';
import { ChartSettingsState } from './Toolbar';
import { WhalePrintPoint } from './LiveOrderFlowCharts';
import { MiniTickerEntry, subscribeMiniTickers } from '../services/binanceWs';
import {
  computeDayReferenceLevels,
  computeLargerTfCandleLevels,
  computePeriodHighLow,
  computePreviousDayLevels,
  computePreviousLargerTfCandleLevels,
  computePreviousPeriodHighLow,
  computeTodayOpenRange,
  formatOffscreenRefBadge,
  formatRefLabel,
  resolveLargerCandleTf,
} from '../utils/dayLevels';
import {
  AxisLevelBadge,
  CanvasRectBox,
  drawCurrentPricePositionTag,
  drawInsideLeftAxis,
  drawLeftAxisGridLines,
  measureInsideLeftAxis,
  resolveSafeAxisSpan,
  resolveSafeAxisStep,
} from '../utils/chartAxis';
import { drawGlobalSessionXAxis } from '../utils/marketSessions';
import {
  filterRelevantHighEvents,
  useMacroCalendarEvents,
} from '../services/macroCalendar';
import { drawMacroEventOverlay } from '../utils/macroEventOverlay';
import { computeChartKeyLevels, drawKeyLevelsOverlay, keyLevelsToAxisBadges } from '../utils/keyLevelsOverlay';
import { computeCandleCluster, drawCandleClusterOverlay } from '../utils/candleCluster';
import { drawLowerTfZoomOverlay, resolveLowerZoomTf, ZoomBoxRect } from '../utils/lowerTfZoom';
import { drawHigherTfCandleOverlay, resolveHigherCandleOverlayTf } from '../utils/higherTfCandle';
import { candleClusterStore } from '../services/candleClusterStream';
import { CandleClusterModal } from './CandleClusterModal';
import { ChartToolsMenu } from './ChartToolsMenu';
import {
  ChartDrawingItem,
  ChartDrawingTool,
  DRAWING_COLORS,
  hitTestDrawing,
  renderChartDrawings,
} from '../utils/chartDrawings';
import { QuantPriceForecast, computeQuantPriceForecast } from '../utils/priceForecast';
import {
  ChartDivergenceSegment,
  ChartVolumeAnalysis,
  PriceVolDivergenceReport,
  computeChartVolumeAnalysis,
  detectChartDivergenceSegments,
  detectPriceVolDivergences,
  drawAutoFibonacciOverlay,
  drawChartDivergenceOverlay,
  drawChartForecastConeOverlay,
  drawChartVolumeOverlay,
  drawPriceVolDivergenceOverlay,
} from '../utils/chartQuantOverlay';
import {
  ArrowUpRight,
  Bell,
  Brush,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  ChevronsRight,
  Columns,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  GitCompareArrows,
  Minus,
  MousePointer2,
  MoveUpRight,
  Pause,
  PenTool,
  Percent,
  Play,
  RotateCcw,
  Ruler,
  Scissors,
  SeparatorVertical,
  SkipBack,
  SkipForward,
  Square,
  Target,
  Trash2,
  TrendingUp,
  Type,
  Undo2,
  Check,
  Edit3,
  Settings,
  SlidersHorizontal,
  Minimize2,
  X,
} from 'lucide-react';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface ChartHandle {
  focusIdx: (i: number) => void;
  fitAll: () => void;
  resetView: () => void;
  panByFraction: (fraction: number) => void;
  zoomByFactor: (factor: number) => void;
  exportPng: () => void;
  toggleFullscreen: () => void;
}

interface ChartContainerProps {
  sym: string;
  src: SymbolSource;
  tf: string;
  dataSource: 'spot' | 'fut';
  theme: 'slate' | 'paper';
  candles: Candle[];
  analysisCandles?: Candle[];
  haCandles: Candle[];
  bb: { up: (number | null)[]; mid: (number | null)[]; lo: (number | null)[] } | null;
  res: AnalyzeResult | null;
  ind: PaneIndicators | null;
  priceInd: PriceIndicatorLines | null;
  smc: SmcData | null;
  extraStats: ExtraStats | null;
  majorLevels?: MajorLevelAnalysisResult | null;
  selectedMajorLevelId?: string | null;
  groupedBook: OrderBookGrouped | null;
  sessions: SessionDef[];
  settings: ChartSettingsState;
  selectedBarIdx: number | null;
  loading: boolean;
  errorMsg: string;
  whalePrints?: WhalePrintPoint[];
  totalCandlesCount?: number;
  replayCount?: number | null;
  replayPlaying?: boolean;
  replaySpeed?: number;
  replayPickMode?: boolean;
  onReplayStart?: (startBars?: number) => void;
  onReplayStep?: (delta: number) => void;
  onReplaySeek?: (count: number) => void;
  onReplayTogglePlay?: () => void;
  onReplaySpeedChange?: (speed: number) => void;
  onReplayTogglePick?: (next?: boolean) => void;
  onReplayCutAt?: (barCount: number) => void;
  onReplayExit?: () => void;
  onUpdateSettings: (patch: Partial<ChartSettingsState>) => void;
  onChangeTf?: (tf: string) => void;
  onUpdateSessions?: (sessions: SessionDef[]) => void;
  onSimulateFromChart?: (prefill: SimPrefillTarget) => void;
  onToast: (msg: string) => void;
  showChartControls?: boolean;
  toolbarMenuOpen?: boolean;
  onHideControls?: () => void;
  onFullscreenChange?: (fs: boolean) => void;
  chartOverlayControls?: React.ReactNode;
}

function rgba(col: string, a: number): string {
  let c = String(col).trim();
  if (c[0] !== '#') return c;
  if (c.length === 4) {
    c = '#' + [...c.slice(1)].map((x) => x + x).join('');
  }
  const n = parseInt(c.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function getCssColors(themeOverride?: 'slate' | 'paper') {
  const isDark = themeOverride
    ? themeOverride === 'slate'
    : document.documentElement.classList.contains('dark');
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string) => cs.getPropertyValue(n).trim();
  return {
    bg: v('--chart') || (isDark ? '#0b0f17' : '#ffffff'),
    grid: v('--grid') || (isDark ? '#151c28' : '#f1f5f9'),
    mute: v('--mute') || (isDark ? '#94a3b8' : '#64748b'),
    line: v('--line') || (isDark ? '#1e293b' : '#e2e8f0'),
    up: v('--up') || (isDark ? '#10b981' : '#059669'),
    down: v('--down') || (isDark ? '#ef4444' : '#dc2626'),
    acc: v('--accent') || (isDark ? '#f59e0b' : '#d97706'),
    acc2: v('--accent2') || (isDark ? '#3b82f6' : '#2563eb'),
    e1: v('--ema1') || (isDark ? '#fbbf24' : '#f59e0b'),
    e2: v('--ema2') || (isDark ? '#3b82f6' : '#2563eb'),
    bb: v('--bb') || (isDark ? '#94a3b8' : '#64748b'),
    tx: v('--text') || (isDark ? '#f1f5f9' : '#0f172a'),
    tag: v('--tag') || (isDark ? '#111827' : '#f8fafc'),
  };
}

function lwTick(t: number, type: number, zone: string = INDIA_TZ): string {
  const d = timeParts(t * 1000, zone);
  if (type === 0) return String(d.year);
  if (type === 1) return MON[d.month - 1] || '';
  if (type === 2) return `${pad2(d.day)} ${MON[d.month - 1] || ''}`;
  return `${pad2(d.hour)}:${pad2(d.minute)}`;
}

function paneFmt(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e5) return fv(v);
  if (a >= 100) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  if (a === 0) return '0';
  return v.toPrecision(3);
}

const rangeEq = (a: { from: number; to: number }, b: { from: number; to: number }) =>
  Math.abs(a.from - b.from) < 1e-6 && Math.abs(a.to - b.to) < 1e-6;

function safeSetLogicalRange(chart: any, range: { from: number; to: number } | null | undefined) {
  if (!chart || !range) return;
  const { from, to } = range;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) return;
  try {
    chart.timeScale().setVisibleLogicalRange({ from, to });
  } catch {
    // ignore invalid or disposed chart state
  }
}

/**
 * Detects when the user manually scrolls the chart to the right (toward newer bars or right whitespace)
 * and temporarily pauses auto-scroll so incoming ticks do not snap the viewport back to the latest price.
 */
function useManualRightScrollPause(pauseMs = 5000) {
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const prevToRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resumeAutoScroll = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (pausedRef.current) {
      pausedRef.current = false;
      setPaused(false);
    }
  }, []);

  const pauseAutoScroll = useCallback(() => {
    pausedRef.current = true;
    setPaused(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      pausedRef.current = false;
      setPaused(false);
    }, pauseMs);
  }, [pauseMs]);

  const recordRange = useCallback(
    (range: { from: number; to: number }, isUserGesture: boolean) => {
      const prevTo = prevToRef.current;
      prevToRef.current = range.to;
      if (isUserGesture && prevTo !== null && range.to > prevTo + 0.05) {
        pauseAutoScroll();
      }
    },
    [pauseAutoScroll]
  );

  const syncBaselineTo = useCallback((to: number | null) => {
    prevToRef.current = to;
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return {
    autoScrollPaused: paused,
    autoScrollPausedRef: pausedRef,
    pauseAutoScroll,
    resumeAutoScroll,
    recordRange,
    syncBaselineTo,
  };
}

export const ChartContainer = memo(forwardRef<ChartHandle, ChartContainerProps>(function ChartContainer(
  {
    sym,
    src,
    tf,
    dataSource,
    theme,
    candles,
    analysisCandles,
    haCandles,
    bb,
    res,
    ind,
    priceInd,
    smc,
    extraStats,
    majorLevels = null,
    selectedMajorLevelId = null,
    groupedBook,
    sessions,
    settings,
    selectedBarIdx,
    loading,
    errorMsg,
    whalePrints = [],
    totalCandlesCount,
    replayCount = null,
    replayPlaying = false,
    replaySpeed = 2,
    replayPickMode = false,
    onReplayStart,
    onReplayStep,
    onReplaySeek,
    onReplayTogglePlay,
    onReplaySpeedChange,
    onReplayTogglePick,
    onReplayCutAt,
    onReplayExit,
    onUpdateSettings,
    onChangeTf,
    onUpdateSessions,
    onSimulateFromChart,
    onToast,
    showChartControls = true,
    toolbarMenuOpen = false,
    onHideControls,
    onFullscreenChange,
  },
  ref
) {
  const {
    simTrades,
    simOrders,
    simAlerts,
    holdings,
    addSimAlert,
    openSimTrade,
    closeSimTrade,
    partialCloseSimTrade,
    updateSimTradeTargets,
  } = useAppData();
  const chartTz = settings.chartTz || INDIA_TZ;
  const [editingTradeId, setEditingTradeId] = useState<string | null>(null);
  const [editSlPrice, setEditSlPrice] = useState<string>('');
  const [editTpPrice, setEditTpPrice] = useState<string>('');
  const [quickTradeConfigOpen, setQuickTradeConfigOpen] = useState<boolean>(false);
  const [chartPositionsOpen, setChartPositionsOpen] = useState<boolean>(false);
  const [quickTradeExpanded, setQuickTradeExpanded] = useState<boolean>(() =>
    Boolean(readStorageJson('td-chart-qt-expanded-v1', false))
  );
  const [leftHudBucket, setLeftHudBucket] = useState<64 | 74 | 88 | 104>(64);
  const toggleQuickTradeExpanded = useCallback((next?: boolean) => {
    setQuickTradeExpanded((prev) => {
      const resolved = typeof next === 'boolean' ? next : !prev;
      writeStorageJson('td-chart-qt-expanded-v1', resolved);
      if (!resolved) setChartPositionsOpen(false);
      return resolved;
    });
  }, []);
  const cardRef = useRef<HTMLDivElement>(null);
  const lwcHostRef = useRef<HTMLDivElement>(null);
  const bgCvRef = useRef<HTMLCanvasElement>(null);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const paneHostRefs = useRef<(HTMLDivElement | null)[]>([null, null, null]);
  const paneWrapRefs = useRef<(HTMLDivElement | null)[]>([null, null, null]);
  const paneCvRefs = useRef<(HTMLCanvasElement | null)[]>([null, null, null]);
  const pointerYRef = useRef<number | null>(null);
  const pointerXRef = useRef<number | null>(null);
  const patternMenuRef = useRef<HTMLDivElement>(null);
  const chartMenuRef = useRef<HTMLDivElement>(null);
  const controlsBarRef = useRef<HTMLDivElement>(null);
  const ctxMenuRef = useRef<HTMLDivElement>(null);

  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const [paneLabels, setPaneLabels] = useState<[string, string, string]>(['', '', '']);
  const [patternMenuOpen, setPatternMenuOpen] = useState(false);
  const [chartMenuOpen, setChartMenuOpen] = useState(false);
  const [controlsIdleHidden, setControlsIdleHidden] = useState(false);
  const [countdownTick, setCountdownTick] = useState(0);
  const [awayFromLive, setAwayFromLive] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    price: number;
    barIdx: number;
    barTime: number;
  } | null>(null);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const pseudoFullscreenRef = useRef(false);
  pseudoFullscreenRef.current = pseudoFullscreen;
  const isChartFullscreen = nativeFullscreen || pseudoFullscreen;
  const [macroNowMs, setMacroNowMs] = useState<number>(() => Date.now());
  const [isClusterModalOpen, setIsClusterModalOpen] = useState(false);
  const { events: macroEvents } = useMacroCalendarEvents(true);
  const relevantMacroEvents = useMemo(
    () => filterRelevantHighEvents(macroEvents, sym, src),
    [macroEvents, sym, src]
  );
  const upcomingMacroEvents = useMemo(
    () => relevantMacroEvents.filter((e) => e.epoch > macroNowMs).slice(0, 6),
    [relevantMacroEvents, macroNowMs]
  );
  const nextMacroEvent = upcomingMacroEvents[0] ?? null;
  const macroEventsRef = useRef<ForexCalendarEvent[]>(relevantMacroEvents);
  macroEventsRef.current = relevantMacroEvents;
  const [simSnapPrice, setSimSnapPrice] = useState<number | null>(null);
  const [activeTool, setActiveTool] = useState<ChartDrawingTool>('none');
  const [drawPanelOpen, setDrawPanelOpen] = useState<boolean>(() =>
    readStorageJson<boolean>('cd-chart-draw-dock-v1', false)
  );
  const [showDrawings, setShowDrawings] = useState<boolean>(() =>
    readStorageJson<boolean>('cd-chart-drawings-visible-v1', true)
  );
  const [drawColor, setDrawColor] = useState<string>('#3b82f6');
  const [drawingsByKey, setDrawingsByKey] = useState<Record<string, ChartDrawingItem[]>>(() =>
    readStorageJson<Record<string, ChartDrawingItem[]>>('cd-chart-drawings-v1', {})
  );
  const [textPopover, setTextPopover] = useState<{
    x: number;
    y: number;
    logical: number;
    price: number;
    value: string;
  } | null>(null);
  const draftDrawingRef = useRef<ChartDrawingItem | null>(null);
  const channelPendingRef = useRef<ChartDrawingItem | null>(null);
  const drawingOriginRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const hoveredDrawingIdRef = useRef<number | null>(null);
  const drawingSeqRef = useRef(Date.now());
  const bnTickerRef = useRef<MiniTickerEntry | null>(null);
  const dailyCandlesRef = useRef<{ key: string; bars: Candle[] }>({ key: '', bars: [] });
  const htfCandlesRef = useRef<{ key: string; tf: string; bars: Candle[] }>({
    key: '',
    tf: '',
    bars: [],
  });
  const ltfCandlesRef = useRef<{ key: string; tf: string; bars: Candle[] }>({
    key: '',
    tf: '',
    bars: [],
  });
  const htfOverlayCandlesRef = useRef<{ key: string; tf: string; bars: Candle[] }>({
    key: '',
    tf: '',
    bars: [],
  });
  const drawingKey = `${sym}|${src}|${tf}`;
  const currentDrawings = drawingsByKey[drawingKey] || [];
  const [shiftHeld, setShiftHeld] = useState(false);
  const [channelStepTwo, setChannelStepTwo] = useState(false);
  const [showTradeLines, setShowTradeLines] = useState<boolean>(() =>
    readStorageJson<boolean>('cd-chart-tradelines-v1', true)
  );
  const [compareConfig, setCompareConfig] = useState<{
    sym: string;
    label: string;
    src: SymbolSource;
  } | null>(() =>
    readStorageJson<{ sym: string; label: string; src: SymbolSource } | null>(
      'cd-chart-compare-v1',
      null
    )
  );
  const [compareCandles, setCompareCandles] = useState<Candle[]>([]);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState('');
  const tradePriceLinesRef = useRef<any[]>([]);

  useEffect(() => {
    writeStorageJson('cd-chart-tradelines-v1', showTradeLines);
  }, [showTradeLines]);

  useEffect(() => {
    writeStorageJson('cd-chart-compare-v1', compareConfig);
  }, [compareConfig]);

  useEffect(() => {
    writeStorageJson('cd-chart-drawings-v1', drawingsByKey);
  }, [drawingsByKey]);

  useEffect(() => {
    writeStorageJson('cd-chart-drawings-visible-v1', showDrawings);
  }, [showDrawings]);

  useEffect(() => {
    writeStorageJson('cd-chart-draw-dock-v1', drawPanelOpen);
  }, [drawPanelOpen]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (patternMenuRef.current && !patternMenuRef.current.contains(e.target as Node)) {
        setPatternMenuOpen(false);
      }
      if (chartMenuRef.current && !chartMenuRef.current.contains(e.target as Node)) {
        setChartMenuOpen(false);
      }
      if (ctxMenuRef.current && !ctxMenuRef.current.contains(e.target as Node)) {
        setCtxMenu(null);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPatternMenuOpen(false);
        setChartMenuOpen(false);
        setCtxMenu(null);
        if (replayPickMode) onReplayTogglePick?.(false);
        if (pseudoFullscreenRef.current) setPseudoFullscreen(false);
      }
    };
    const onFsChange = () => {
      setNativeFullscreen(Boolean(cardRef.current && document.fullscreenElement === cardRef.current));
    };
    const macroTick = window.setInterval(() => setMacroNowMs(Date.now()), 30_000);
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.clearInterval(macroTick);
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onEsc);
    };
  }, []);

  useEffect(() => {
    onFullscreenChange?.(isChartFullscreen);
  }, [isChartFullscreen, onFullscreenChange]);

  const autoHide2s = Boolean(settings.autoHideControls2s);
  const hoverReveal = Boolean(settings.hoverRevealControls);

  useEffect(() => {
    if (!showChartControls || !hoverReveal) return;
    const host = lwcHostRef.current?.parentElement;
    if (!host) return;
    const anyMenuOpen = Boolean(toolbarMenuOpen || chartMenuOpen);
    if (anyMenuOpen) {
      setControlsIdleHidden(false);
      return;
    }
    let hideTimer: number | null = null;
    const cancelHide = () => {
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
        hideTimer = null;
      }
    };
    const scheduleHide = () => {
      cancelHide();
      hideTimer = window.setTimeout(() => {
        setControlsIdleHidden(true);
      }, 280);
    };
    const onMove = (e: PointerEvent) => {
      const barEl = controlsBarRef.current;
      if (barEl && barEl.contains(e.target as Node)) {
        cancelHide();
        setControlsIdleHidden(false);
        return;
      }
      const rect = host.getBoundingClientRect();
      const relY = e.clientY - rect.top;
      const relX = e.clientX - rect.left;
      if (relY >= 0 && relY <= 58 && relX >= rect.width * 0.2) {
        cancelHide();
        setControlsIdleHidden(false);
      } else {
        scheduleHide();
      }
    };
    const onLeave = () => scheduleHide();
    host.addEventListener('pointermove', onMove, { passive: true });
    host.addEventListener('pointerleave', onLeave, { passive: true });
    scheduleHide();
    return () => {
      cancelHide();
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
    };
  }, [showChartControls, hoverReveal, toolbarMenuOpen, chartMenuOpen]);

  useEffect(() => {
    if (!showChartControls || (!autoHide2s && !hoverReveal)) {
      setControlsIdleHidden(false);
      return;
    }
    if (!autoHide2s) return;
    if (controlsIdleHidden) return;
    const anyMenuOpen = Boolean(toolbarMenuOpen || chartMenuOpen);
    if (anyMenuOpen) return;

    let timer: number | null = null;
    const clear = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
    const schedule = () => {
      clear();
      const activeEl = document.activeElement;
      if (
        activeEl &&
        activeEl.tagName === 'SELECT' &&
        controlsBarRef.current?.contains(activeEl)
      ) {
        return;
      }
      setCountdownTick((c) => c + 1);
      timer = window.setTimeout(() => {
        setControlsIdleHidden(true);
      }, 2000);
    };

    const bar = controlsBarRef.current;
    const onClickOrAction = () => schedule();
    const onFocusOut = () => schedule();
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t.tagName === 'SELECT') clear();
    };

    bar?.addEventListener('pointerdown', onClickOrAction, true);
    bar?.addEventListener('change', onClickOrAction, true);
    bar?.addEventListener('keydown', onClickOrAction, true);
    bar?.addEventListener('focusin', onFocusIn, true);
    bar?.addEventListener('focusout', onFocusOut, true);
    schedule();

    return () => {
      clear();
      bar?.removeEventListener('pointerdown', onClickOrAction, true);
      bar?.removeEventListener('change', onClickOrAction, true);
      bar?.removeEventListener('keydown', onClickOrAction, true);
      bar?.removeEventListener('focusin', onFocusIn, true);
      bar?.removeEventListener('focusout', onFocusOut, true);
    };
  }, [
    showChartControls,
    autoHide2s,
    controlsIdleHidden,
    toolbarMenuOpen,
    chartMenuOpen,
  ]);

  const {
    autoScrollPaused,
    autoScrollPausedRef,
    pauseAutoScroll,
    resumeAutoScroll,
    recordRange,
    syncBaselineTo,
  } = useManualRightScrollPause(5000);

  const lwRef = useRef<{
    chart: any;
    main: any;
    volSeries: any;
    mainType: string | null;
    lines: Record<string, any>;
    lineOn: Record<string, boolean>;
    panes: {
      chart: any;
      pl: any[];
      ph: any;
      anchor: any;
      levelVals: number[];
      lastVal: number | null;
      isUp: boolean;
      plevels: { s: any; l: any }[];
      lastW: number;
      ro: ResizeObserver | null;
      interactUntil: number;
    }[];
    t: number[];
    idx: Map<number, number>;
    prec: number | null;
    slotBucket: boolean | null;
    lastW: number;
    isApplyingData: boolean;
    isSyncingRange: boolean;
    suppressUntil: number;
    userGestureUntil: number;
    prevKey: string;
    view: { count: number; off: number };
    raf: number;
    viewRaf: number;
    lastSync: {
      symTfKey: string;
      type: string;
      count: number;
      firstT: number;
      firstO: number;
      firstH: number;
      firstL: number;
      firstC: number;
      lastT: number;
      lastClosed: boolean;
      theme: string;
      settingsRef: any;
      selectedBarIdx: number | null;
      resRef: any;
      bbRef: any;
      indRef: any;
      priceIndRef: any;
      smcRef: any;
      extraStatsRef: any;
      majorLevelsRef: any;
      groupedBookRef: any;
      sessionsRef: any;
      compareKey: string;
    } | null;
  }>({
    chart: null,
    main: null,
    volSeries: null,
    mainType: null,
    lines: {},
    lineOn: {},
    panes: [0, 1, 2].map(() => ({
      chart: null,
      pl: [],
      ph: null,
      anchor: null,
      levelVals: [],
      lastVal: null,
      isUp: true,
      plevels: [],
      lastW: 0,
      ro: null,
      interactUntil: 0,
    })),
    t: [],
    idx: new Map(),
    prec: null,
    slotBucket: null,
    lastW: 0,
    isApplyingData: false,
    isSyncingRange: false,
    suppressUntil: 0,
    userGestureUntil: 0,
    prevKey: '',
    view: { count: 120, off: -2 },
    raf: 0,
    viewRaf: 0,
    lastSync: null,
  });

  // Heavy chart overlays use throttled analysisCandles reference (matching ChartSidePanels & PriceForecastPanel) so WeakMap cache hits and 65ms live ticks stay lag-free
  const quantCandles = analysisCandles ?? candles;

  // On-chart quantitative forecast cone & HUD memoization (computed only when overlay/HUD is active)
  const chartForecast = useMemo<QuantPriceForecast | null>(() => {
    if (settings.cleanChart || (!settings.forecastOverlayOn && !settings.chartRegimeHudOn)) {
      return null;
    }
    return computeQuantPriceForecast({
      symbol: sym,
      tf,
      horizon: 'swing',
      candles: quantCandles,
      res,
      ev: null,
      ind,
      priceInd,
      smc,
      extraStats,
      majorLevels: majorLevels ?? null,
      includeValidation: false,
    });
  }, [
    settings.cleanChart,
    settings.forecastOverlayOn,
    settings.chartRegimeHudOn,
    sym,
    tf,
    quantCandles,
    res,
    ind,
    priceInd,
    smc,
    extraStats,
    majorLevels,
  ]);

  const divSegments = useMemo<ChartDivergenceSegment[]>(() => {
    if (settings.cleanChart || !settings.divergencesOn) return [];
    return detectChartDivergenceSegments(quantCandles, res, ind);
  }, [settings.cleanChart, settings.divergencesOn, quantCandles, res, ind]);

  const chartVolAnalysis = useMemo<ChartVolumeAnalysis | null>(() => {
    if (settings.cleanChart || (!settings.volAnalysisOn && !settings.chartRegimeHudOn && !settings.pvDivOn)) return null;
    return computeChartVolumeAnalysis(quantCandles, ind);
  }, [settings.cleanChart, settings.volAnalysisOn, settings.chartRegimeHudOn, settings.pvDivOn, quantCandles, ind]);

  const pvDivReport = useMemo<PriceVolDivergenceReport | null>(() => {
    if (settings.cleanChart || (!settings.pvDivOn && !settings.volAnalysisOn && !settings.chartRegimeHudOn)) return null;
    return detectPriceVolDivergences(quantCandles, ind);
  }, [settings.cleanChart, settings.pvDivOn, settings.volAnalysisOn, settings.chartRegimeHudOn, quantCandles, ind]);

  // Always hold latest render props in a ref for canvas overlay & event callbacks
  const latestRef = useRef({
    sym,
    src,
    dataSource,
    tf,
    candles,
    haCandles,
    res,
    priceInd,
    smc,
    extraStats,
    majorLevels,
    selectedMajorLevelId,
    groupedBook,
    sessions,
    settings,
    selectedBarIdx,
    hover,
    theme,
    drawings: currentDrawings,
    showDrawings,
    activeTool,
    whalePrints,
    simTrades,
    holdings,
    showTradeLines,
    chartForecast,
    divSegments,
    chartVolAnalysis,
    pvDivReport,
  });
  latestRef.current = {
    sym,
    src,
    dataSource,
    tf,
    candles,
    haCandles,
    res,
    priceInd,
    smc,
    extraStats,
    majorLevels,
    selectedMajorLevelId,
    groupedBook,
    sessions,
    settings,
    selectedBarIdx,
    hover,
    theme,
    drawings: currentDrawings,
    showDrawings,
    activeTool,
    whalePrints,
    simTrades,
    holdings,
    showTradeLines,
    chartForecast,
    divSegments,
    chartVolAnalysis,
    pvDivReport,
  };

  const patternSelected = useCallback((p: Pattern) => {
    const st = latestRef.current.settings;
    if (!st.chartPatternsOn) return false;
    if (!st.patternCats[patternCategory(p)]) return false;
    const grp = candlePatternGroup(p.name);
    if (st.patternGroups && st.patternGroups[grp] === false) return false;
    return true;
  }, []);

  const updateMarkers = useCallback(() => {
    const lw = lwRef.current;
    const { candles: c, res: r, settings: st } = latestRef.current;
    if (!lw.chart || !lw.main || !r || !c.length || lw.t.length !== c.length) return;
    const C = getCssColors(latestRef.current.theme);
    const ts = lw.chart.timeScale();
    const lr = ts.getVisibleLogicalRange();
    const w = ts.width();
    const slot = lr && w ? w / Math.max(1, lr.to - lr.from + 1) : 8;
    const big = slot >= 9;
    lw.slotBucket = big;

    let lastPi = -1;
    for (const p of r.patterns) {
      if (patternSelected(p) && p.i > lastPi) lastPi = p.i;
    }

    if (st.cleanChart) {
      lw.main.setMarkers([]);
      return;
    }

    const markers: any[] = [];
    for (let i = 0; i < c.length; i++) {
      const tVal = lw.t[i];
      if (!Number.isFinite(tVal)) continue;
      if (st.swOn) {
        if (r.swH[i]) {
          markers.push({
            time: tVal,
            position: 'aboveBar',
            color: C.down,
            shape: 'circle',
            size: 1,
          });
        }
        if (r.swL[i]) {
          markers.push({
            time: tVal,
            position: 'belowBar',
            color: C.up,
            shape: 'circle',
            size: 1,
          });
        }
      }
      if (st.chartPatternsOn) {
        const b = (r.byIdx.get(i) || [])
          .filter(patternSelected)
          .sort((a, z) => z.score - a.score)[0];
        if (!b) continue;
        const isCandlePat = patternCategory(b) === 'candlestick';
        const minThreshold = isCandlePat && st.minScore <= 40 ? Math.min(st.minScore, 20) : st.minScore;
        if (b.score < minThreshold) continue;
        if (st.keyOnly && !(i === lastPi || /HH|LL/.test(b.why.sw || ''))) continue;
        markers.push({
          time: tVal,
          position: b.dir > 0 ? 'belowBar' : 'aboveBar',
          color: b.dir > 0 ? C.up : b.dir < 0 ? C.down : C.acc,
          shape: b.dir > 0 ? 'arrowUp' : b.dir < 0 ? 'arrowDown' : 'circle',
          size: b.score >= 75 ? 2 : 1,
          text: !st.patternLabelsOn && b.score >= 65 && big ? `${b.short} ${b.score}` : '',
        });
      }
    }
    lw.main.setMarkers(markers);
  }, [patternSelected]);

  const drawOverlay = useCallback(() => {
    const lw = lwRef.current;
    lw.raf = 0;
    const cv = cvRef.current;
    if (!cv || !cv.parentElement) return;
    const dpr = window.devicePixelRatio || 1;
    const W = cv.parentElement.clientWidth;
    const H = cv.parentElement.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      cv.style.width = W + 'px';
      cv.style.height = H + 'px';
    }
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    const bgCv = bgCvRef.current;
    let bgG: CanvasRenderingContext2D | null = null;
    if (bgCv && bgCv.parentElement) {
      if (bgCv.width !== Math.round(W * dpr) || bgCv.height !== Math.round(H * dpr)) {
        bgCv.width = Math.round(W * dpr);
        bgCv.height = Math.round(H * dpr);
        bgCv.style.width = W + 'px';
        bgCv.style.height = H + 'px';
      }
      bgG = bgCv.getContext('2d');
      if (bgG) {
        bgG.setTransform(dpr, 0, 0, dpr, 0, 0);
        bgG.clearRect(0, 0, W, H);
      }
    }

    const {
      candles: c,
      haCandles: ha,
      res: r,
      priceInd: pInd,
      smc: sm,
      extraStats: X,
      majorLevels: ML,
      selectedMajorLevelId: selLvlId,
      groupedBook: G,
      sessions: sess,
      settings: st,
      selectedBarIdx: sel,
      hover: hv,
      drawings: savedDrawings,
      showDrawings: drawingsVisible,
      activeTool: curTool,
      whalePrints: whales,
    } = latestRef.current;

    const n = c.length;
    if (!lw.chart || !lw.main || !n || !r || lw.t.length !== n) return;
    const ts = lw.chart.timeScale();
    const lr = ts.getVisibleLogicalRange();
    if (!lr) return;

    const padR = lw.chart.priceScale('right').width() || 0;
    const padB = ts.height() || 26;
    const C = getCssColors(latestRef.current.theme);
    const pTop = 0;
    const pH = H - padB;
    const i0 = Math.max(0, Math.floor(lr.from));
    const i1 = Math.min(n - 1, Math.ceil(lr.to));
    if (i1 < i0) return;

    const lastBar = c[n - 1];
    const isCryptoChart = latestRef.current.src === 'bn';
    const refVisible = !st.refLevelsHidden;
    const showPctAndBias = st.refPctAndBiasOn !== false;
    const showMidAndBody = st.refMidZoneOn !== false;
    const showOffscreenBadges = st.refOffscreenBadgesOn !== false;

    const dayLevels =
      refVisible && st.dayLevelsOn !== false
        ? computeDayReferenceLevels({
            candles: c,
            sym: latestRef.current.sym,
            src: latestRef.current.src,
            tf: latestRef.current.tf,
            bnTicker: bnTickerRef.current,
          })
        : null;
    const baseFeedKey = `${latestRef.current.sym}|${latestRef.current.src}|${latestRef.current.dataSource}`;
    const dailyBarsForRef =
      latestRef.current.tf === '1d'
        ? c
        : dailyCandlesRef.current.key === baseFeedKey
          ? dailyCandlesRef.current.bars
          : undefined;
    const todayOpenRange =
      refVisible && st.todayOpenLevelsOn
        ? computeTodayOpenRange({
            candles: c,
            dailyCandles: dailyBarsForRef,
            sym: latestRef.current.sym,
            src: latestRef.current.src,
            tf: latestRef.current.tf,
          })
        : null;
    const weekLevels =
      refVisible && st.weekLevelsOn
        ? computePeriodHighLow({
            candles: c,
            dailyCandles: dailyBarsForRef,
            src: latestRef.current.src,
            period: 'week',
          })
        : null;
    const monthLevels =
      refVisible && st.monthLevelsOn
        ? computePeriodHighLow({
            candles: c,
            dailyCandles: dailyBarsForRef,
            src: latestRef.current.src,
            period: 'month',
          })
        : null;
    const prevDayLevels =
      refVisible && st.prevDayLevelsOn
        ? computePreviousDayLevels({
            candles: c,
            dailyCandles: dailyBarsForRef,
            src: latestRef.current.src,
          })
        : null;
    const prevWeekLevels =
      refVisible && st.prevWeekLevelsOn
        ? computePreviousPeriodHighLow({
            candles: c,
            dailyCandles: dailyBarsForRef,
            src: latestRef.current.src,
            period: 'week',
          })
        : null;
    const prevMonthLevels =
      refVisible && st.prevMonthLevelsOn
        ? computePreviousPeriodHighLow({
            candles: c,
            dailyCandles: dailyBarsForRef,
            src: latestRef.current.src,
            period: 'month',
          })
        : null;
    const needAnyHtf = refVisible && (st.htfCandleLevelsOn || st.prevHtfLevelsOn);
    const resolvedHtfTf = needAnyHtf
      ? resolveLargerCandleTf(latestRef.current.tf, st.htfCandleTf, latestRef.current.src)
      : '';
    const htfBarsForRef =
      needAnyHtf && resolvedHtfTf
        ? resolvedHtfTf === latestRef.current.tf
          ? c
          : htfCandlesRef.current.key === baseFeedKey && htfCandlesRef.current.tf === resolvedHtfTf
            ? htfCandlesRef.current.bars
            : undefined
        : undefined;
    const htfLevels =
      refVisible && st.htfCandleLevelsOn && resolvedHtfTf
        ? computeLargerTfCandleLevels({
            candles: c,
            htfCandles: htfBarsForRef,
            dailyCandles: dailyBarsForRef,
            resolvedTf: resolvedHtfTf,
            src: latestRef.current.src,
          })
        : null;
    const prevHtfLevels =
      refVisible && st.prevHtfLevelsOn && resolvedHtfTf
        ? computePreviousLargerTfCandleLevels({
            candles: c,
            htfCandles: htfBarsForRef,
            dailyCandles: dailyBarsForRef,
            resolvedTf: resolvedHtfTf,
            src: latestRef.current.src,
          })
        : null;

    const isDarkTheme = latestRef.current.theme === 'slate';
    const levelInkCol = isDarkTheme ? '#e2e8f0' : '#000000';
    const dayStartCol = isDarkTheme ? '#f59e0b' : '#b45309';
    const todayOpenDynamicCol =
      todayOpenRange && showPctAndBias
        ? lastBar.c >= todayOpenRange.open
          ? isDarkTheme
            ? '#34d399'
            : '#059669'
          : isDarkTheme
            ? '#fb7185'
            : '#e11d48'
        : dayStartCol;
    const todayHLCol = isDarkTheme ? '#38bdf8' : '#0369a1';
    const weekCol = isDarkTheme ? '#818cf8' : '#4338ca';
    const monthCol = isDarkTheme ? '#c084fc' : '#7e22ce';
    const htfCol = isDarkTheme ? '#34d399' : '#047857';
    const prevDayCol = isDarkTheme ? '#fb923c' : '#c2410c';
    const prevWeekCol = isDarkTheme ? '#a78bfa' : '#5b21b6';
    const prevMonthCol = isDarkTheme ? '#e879f9' : '#a21caf';
    const prevHtfCol = isDarkTheme ? '#2dd4bf' : '#0f766e';
    const refLines: {
      price: number;
      color: string;
      label: string;
      shortTag: string;
      anchorX: number;
      dash: number[];
      width: number;
    }[] = [];

    if (st.dayLevelsOn !== false && dayLevels) {
      refLines.push(
        {
          price: dayLevels.high24h,
          color: levelInkCol,
          label: formatRefLabel('', dayLevels.high24h, lastBar.c, showPctAndBias),
          shortTag: `${dayLevels.label24h}H`,
          anchorX: -1,
          dash: [4, 3],
          width: 1.9,
        },
        {
          price: dayLevels.low24h,
          color: levelInkCol,
          label: formatRefLabel('', dayLevels.low24h, lastBar.c, showPctAndBias),
          shortTag: `${dayLevels.label24h}L`,
          anchorX: -1,
          dash: [4, 3],
          width: 1.9,
        }
      );
    }

    if (todayOpenRange) {
      refLines.push(
        {
          price: todayOpenRange.open,
          color: todayOpenDynamicCol,
          label: formatRefLabel('TO', todayOpenRange.open, lastBar.c, showPctAndBias),
          shortTag: 'TO',
          anchorX: -1,
          dash: [3, 3],
          width: 1.65,
        },
        {
          price: todayOpenRange.high,
          color: todayHLCol,
          label: formatRefLabel('DH', todayOpenRange.high, lastBar.c, showPctAndBias),
          shortTag: 'DH',
          anchorX: -1,
          dash: [5, 3],
          width: 1.65,
        },
        {
          price: todayOpenRange.low,
          color: todayHLCol,
          label: formatRefLabel('DL', todayOpenRange.low, lastBar.c, showPctAndBias),
          shortTag: 'DL',
          anchorX: -1,
          dash: [5, 3],
          width: 1.65,
        }
      );
    }

    if (weekLevels) {
      refLines.push(
        {
          price: weekLevels.high,
          color: weekCol,
          label: formatRefLabel('WH', weekLevels.high, lastBar.c, showPctAndBias),
          shortTag: 'WH',
          anchorX: -1,
          dash: [6, 3],
          width: 1.75,
        },
        {
          price: weekLevels.low,
          color: weekCol,
          label: formatRefLabel('WL', weekLevels.low, lastBar.c, showPctAndBias),
          shortTag: 'WL',
          anchorX: -1,
          dash: [6, 3],
          width: 1.75,
        }
      );
    }

    if (monthLevels) {
      refLines.push(
        {
          price: monthLevels.high,
          color: monthCol,
          label: formatRefLabel('MH', monthLevels.high, lastBar.c, showPctAndBias),
          shortTag: 'MH',
          anchorX: -1,
          dash: [8, 4],
          width: 1.85,
        },
        {
          price: monthLevels.low,
          color: monthCol,
          label: formatRefLabel('ML', monthLevels.low, lastBar.c, showPctAndBias),
          shortTag: 'ML',
          anchorX: -1,
          dash: [8, 4],
          width: 1.85,
        }
      );
    }

    if (htfLevels) {
      refLines.push(
        {
          price: htfLevels.high,
          color: htfCol,
          label: formatRefLabel(`${htfLevels.label}H`, htfLevels.high, lastBar.c, showPctAndBias),
          shortTag: `${htfLevels.label}H`,
          anchorX: -1,
          dash: [4, 2],
          width: 1.7,
        },
        {
          price: htfLevels.low,
          color: htfCol,
          label: formatRefLabel(`${htfLevels.label}L`, htfLevels.low, lastBar.c, showPctAndBias),
          shortTag: `${htfLevels.label}L`,
          anchorX: -1,
          dash: [4, 2],
          width: 1.7,
        }
      );
    }

    if (prevDayLevels) {
      refLines.push(
        {
          price: prevDayLevels.high,
          color: prevDayCol,
          label: formatRefLabel('PDH', prevDayLevels.high, lastBar.c, showPctAndBias),
          shortTag: 'PDH',
          anchorX: -1,
          dash: [3, 4],
          width: 1.6,
        },
        {
          price: prevDayLevels.low,
          color: prevDayCol,
          label: formatRefLabel('PDL', prevDayLevels.low, lastBar.c, showPctAndBias),
          shortTag: 'PDL',
          anchorX: -1,
          dash: [3, 4],
          width: 1.6,
        }
      );
    }

    if (prevWeekLevels) {
      refLines.push(
        {
          price: prevWeekLevels.high,
          color: prevWeekCol,
          label: formatRefLabel('PWH', prevWeekLevels.high, lastBar.c, showPctAndBias),
          shortTag: 'PWH',
          anchorX: -1,
          dash: [5, 4],
          width: 1.65,
        },
        {
          price: prevWeekLevels.low,
          color: prevWeekCol,
          label: formatRefLabel('PWL', prevWeekLevels.low, lastBar.c, showPctAndBias),
          shortTag: 'PWL',
          anchorX: -1,
          dash: [5, 4],
          width: 1.65,
        }
      );
    }

    if (prevMonthLevels) {
      refLines.push(
        {
          price: prevMonthLevels.high,
          color: prevMonthCol,
          label: formatRefLabel('PMH', prevMonthLevels.high, lastBar.c, showPctAndBias),
          shortTag: 'PMH',
          anchorX: -1,
          dash: [7, 4],
          width: 1.7,
        },
        {
          price: prevMonthLevels.low,
          color: prevMonthCol,
          label: formatRefLabel('PML', prevMonthLevels.low, lastBar.c, showPctAndBias),
          shortTag: 'PML',
          anchorX: -1,
          dash: [7, 4],
          width: 1.7,
        }
      );
    }

    if (prevHtfLevels) {
      refLines.push(
        {
          price: prevHtfLevels.high,
          color: prevHtfCol,
          label: formatRefLabel(`${prevHtfLevels.label}H`, prevHtfLevels.high, lastBar.c, showPctAndBias),
          shortTag: `${prevHtfLevels.label}H`,
          anchorX: -1,
          dash: [2, 3],
          width: 1.6,
        },
        {
          price: prevHtfLevels.low,
          color: prevHtfCol,
          label: formatRefLabel(`${prevHtfLevels.label}L`, prevHtfLevels.low, lastBar.c, showPctAndBias),
          shortTag: `${prevHtfLevels.label}L`,
          anchorX: -1,
          dash: [2, 3],
          width: 1.6,
        }
      );
    }

    const dayAxisBadges: AxisLevelBadge[] = refLines.map((dl) => ({
      price: dl.price,
      color: dl.color,
      tag: dl.shortTag,
      label: `${dl.shortTag} ${fp(dl.price)}`,
    }));

    const isClean = Boolean(st.cleanChart);

    const keyLvls =
      st.keyLevelsOn !== false && (!isClean ? !st.majorVolLevelsOn : true)
        ? computeChartKeyLevels({
            candles: c,
            extraStats: X,
            majorLevels: ML,
          })
        : [];
    const keyAxisBadges = keyLvls.length
      ? keyLevelsToAxisBadges(
          keyLvls,
          latestRef.current.theme,
          C.up,
          C.down
        )
      : [];
    const allAxisBadges: AxisLevelBadge[] = [...dayAxisBadges, ...keyAxisBadges];

    const activePointerY = pointerYRef.current ?? (hv ? hv.y : null);
    const hoverPriceVal =
      activePointerY != null && activePointerY >= 0 && activePointerY <= pH
        ? lw.main.coordinateToPrice(activePointerY)
        : null;
    const safeFixedStep = resolveSafeAxisStep(st.yAxisStep, lastBar.c);
    const leftAxisLayout = measureInsideLeftAxis({
      ctx: g,
      plotHeight: pH,
      series: lw.main,
      currentPrice: lastBar.c,
      hoverPrice: hoverPriceVal != null && Number.isFinite(hoverPriceVal) ? hoverPriceVal : null,
      formatPrice: fp,
      levelBadges: allAxisBadges,
      badgePrices: allAxisBadges.map((b) => b.price),
      maxTicks: clamp(Math.floor(pH / 58), 4, 8),
      fixedStep: safeFixedStep,
    });
    const leftLabelX = leftAxisLayout.axisWidth;
    const nextHudBucket: 64 | 74 | 88 | 104 =
      leftLabelX >= 96 ? 104 : leftLabelX >= 80 ? 88 : leftLabelX >= 68 ? 74 : 64;
    setLeftHudBucket((prev) => (prev === nextHudBucket ? prev : nextHudBucket));

    const xOf = (i: number) => {
      const x = ts.logicalToCoordinate(i);
      return x == null ? -9999 : x;
    };
    const yOf = (p: number) => {
      const y = lw.main.priceToCoordinate(p);
      return y == null ? -9999 : y;
    };
    const slot = ts.width() / Math.max(1, lr.to - lr.from + 1);
    const big = slot >= 9;
    if (lw.slotBucket !== null && lw.slotBucket !== big) {
      updateMarkers();
    }

    const bgCtx = bgG || g;
    if (bgG) {
      bgG.save();
      bgG.beginPath();
      bgG.rect(0, 0, Math.max(0, W - padR), Math.max(0, pH));
      bgG.clip();
    }

    g.save();
    g.beginPath();
    g.rect(0, 0, Math.max(0, W - padR), Math.max(0, pH));
    g.clip();

    if (st.yAxisGridOn !== false) {
      drawLeftAxisGridLines({
        ctx: bgCtx,
        plotLeftX: 0,
        plotRightX: Math.max(0, W - padR),
        plotHeight: pH,
        ticks: leftAxisLayout.ticks,
        series: lw.main,
        gridColor: C.grid,
      });
    }

    // Hovered pattern span (only when Chart Patterns enabled)
    const hb = !isClean && st.chartPatternsOn && hv && r.best.get(hv.i);
    if (hb && patternSelected(hb)) {
      bgCtx.fillStyle = C.acc;
      bgCtx.globalAlpha = 0.1;
      bgCtx.fillRect(xOf(hb.s) - slot / 2, pTop, (hb.i - hb.s + 1) * slot, pH - pTop);
      bgCtx.globalAlpha = 1;
    }

    // Selected signal band
    if (!isClean && sel != null) {
      const sbRaw = st.chartPatternsOn ? r.best.get(sel) : null;
      const sb = sbRaw && patternSelected(sbRaw) ? sbRaw : null;
      const s0 = sb ? sb.s : sel;
      const e0 = sb ? sb.i : sel;
      bgCtx.fillStyle = '#ffe066';
      bgCtx.globalAlpha = 0.22;
      bgCtx.fillRect(xOf(s0) - slot / 2, pTop, (e0 - s0 + 1) * slot, pH - pTop);
      bgCtx.globalAlpha = 1;
    }

    if (bgG) {
      bgG.restore();
    }

    // Session & Opening Range overlays
    if (!isClean && (st.sessionOn || st.openingRangeOn)) {
      const nearestIdx = (t: number) => {
        let lo = 0;
        let hi = n - 1;
        while (lo < hi) {
          const m = (lo + hi) >> 1;
          if (c[m].t < t) lo = m + 1;
          else hi = m;
        }
        return lo;
      };
      for (const z of computeSessionRanges(c, sess)) {
        const x = Math.max(0, xOf(nearestIdx(z.t)));
        const drawLvl = (val: number | null, label: string, col: string, dash: number[]) => {
          if (val == null) return;
          const y = yOf(val);
          if (y < pTop || y > pTop + pH) return;
          g.strokeStyle = col;
          g.setLineDash(dash);
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(W - padR, y);
          g.stroke();
          g.setLineDash([]);
          g.fillStyle = col;
          g.textAlign = 'left';
          g.textBaseline = 'bottom';
          g.font = '10px "JetBrains Mono", monospace';
          g.fillText(`${z.name} ${label} ${fp(val)}`, Math.max(leftLabelX, x + 3), y - 2);
        };
        if (st.sessionOn) {
          drawLvl(z.hi, 'H', C.down, [4, 3]);
          drawLvl(z.lo, 'L', C.up, [4, 3]);
        }
        if (st.openingRangeOn) {
          drawLvl(z.opHi, 'OR H', C.acc, [2, 2]);
          drawLvl(z.opLo, 'OR L', C.acc, [2, 2]);
        }
      }
    }

    // SMC / ICT overlays
    if (!isClean && st.smcOn && sm) {
      const xr = W - padR;
      const clampX = (x: number) => Math.max(0, Math.min(xr, x));
      g.font = '10px "JetBrains Mono", monospace';
      g.textBaseline = 'middle';
      const box = (x0: number, top: number, bot: number, col: string, label: string) => {
        const a = clampX(x0);
        const y1 = yOf(top);
        const y2 = yOf(bot);
        const t = Math.min(y1, y2);
        const h = Math.abs(y2 - y1);
        g.globalAlpha = 0.13;
        g.fillStyle = col;
        g.fillRect(a, t, xr - a, h);
        g.globalAlpha = 0.5;
        g.strokeStyle = col;
        g.lineWidth = 1;
        g.strokeRect(a + 0.5, t + 0.5, Math.max(0, xr - a - 1), Math.max(0, h - 1));
        g.globalAlpha = 1;
        g.fillStyle = col;
        g.textAlign = 'left';
        g.fillText(label, a + 4, t + 8);
      };
      for (const f of sm.fvg) {
        if (f.i < i0 || f.i0 > i1) continue;
        box(xOf(f.i0), f.top, f.bot, f.type === 'bull' ? C.up : C.down, 'FVG');
      }
      for (const o of sm.ob) {
        if (o.i < i0 || o.i > i1) continue;
        box(xOf(o.i) - slot / 2, o.top, o.bot, C.bb, 'OB');
      }
      if (sm.mid != null) {
        const my = yOf(sm.mid);
        g.setLineDash([2, 4]);
        g.strokeStyle = C.mute;
        g.globalAlpha = 0.7;
        g.beginPath();
        g.moveTo(0, my);
        g.lineTo(xr, my);
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;
        g.fillStyle = C.mute;
        g.textAlign = 'right';
        g.fillText('EQ 50%', xr - 4, my - 8);
      }
      for (const b of sm.brk) {
        if (b.i < i0 || b.i > i1) continue;
        const x1 = clampX(xOf(b.i));
        const x0 = clampX(xOf(Math.max(i0, b.i - 12)));
        const y = yOf(b.p);
        const col = b.dir > 0 ? C.up : C.down;
        g.strokeStyle = col;
        g.setLineDash([3, 3]);
        g.beginPath();
        g.moveTo(x0, y);
        g.lineTo(x1, y);
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = col;
        g.textAlign = 'center';
        g.fillText(b.kind + (b.dir > 0 ? ' ↑' : ' ↓'), x1, y + (b.dir > 0 ? -9 : 9));
      }
      for (const s of sm.sweeps) {
        if (s.i < i0 || s.i > i1) continue;
        const x = xOf(s.i);
        const y = yOf(s.p);
        g.fillStyle = C.acc;
        g.textAlign = 'center';
        g.fillText('SWEEP', x, y + (s.type === 'high' ? -12 : 12));
      }
    }

    // Order Book max Bid / max Ask wall lines
    if (!isClean && G) {
      for (const [lv, col, lab] of [
        [G.maxBid, C.up, 'MAX BID'],
        [G.maxAsk, C.down, 'MAX ASK'],
      ] as const) {
        if (!lv) continue;
        const y = yOf(lv.p);
        if (y < pTop || y > pTop + pH) continue;
        g.globalAlpha = 0.45;
        g.strokeStyle = col;
        g.setLineDash([6, 4]);
        g.beginPath();
        g.moveTo(0, y + 0.5);
        g.lineTo(W - padR, y + 0.5);
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;
        g.font = '10px "JetBrains Mono", monospace';
        g.fillStyle = col;
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillText(`${lab} ${fp(lv.p)} · ${lv.q.toFixed(2)}`, leftLabelX, y - 8);
      }
    }

    // Visible Range High / Low
    if (!isClean && st.rngOn) {
      const K = st.ctype === 'ha' && ha.length === n ? ha : c;
      let hV = -1e18;
      let lV = 1e18;
      for (let i = i0; i <= i1; i++) {
        if (K[i].h > hV) hV = K[i].h;
        if (K[i].l < lV) lV = K[i].l;
      }
      const cur = c[n - 1].c;
      const pctOf = (v: number) => (v / cur - 1) * 100;
      const fmtPct = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
      const drawHL = (p: number, col: string, txt: string, above: boolean) => {
        const y = Math.round(yOf(p)) + 0.5;
        if (y < pTop || y > pTop + pH) return;
        g.strokeStyle = col;
        g.lineWidth = 1;
        g.globalAlpha = 0.85;
        g.setLineDash([5, 4]);
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(W - padR, y);
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;
        g.font = '10px "JetBrains Mono", monospace';
        g.fillStyle = col;
        g.textAlign = 'right';
        g.textBaseline = above ? 'bottom' : 'top';
        g.fillText(txt, W - padR - 4, above ? y - 3 : y + 3);
      };
      drawHL(hV, C.down, `high ${fp(hV)} · ${fmtPct(pctOf(hV))} from last`, true);
      drawHL(lV, C.up, `low ${fp(lV)} · ${fmtPct(pctOf(lV))} from last`, false);
    }

    // S/R levels & Visible Range Volume Profile (VRVP)
    if (!isClean && X && X.n === n && st.srOn) {
      const drawSR = (z: { p: number; touch: number }, col: string, tag: string) => {
        const y = Math.round(yOf(z.p)) + 0.5;
        if (y < pTop || y > pTop + pH) return;
        g.strokeStyle = col;
        g.lineWidth = 1 + Math.min(3, z.touch - 1);
        g.globalAlpha = 0.7;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(W - padR, y);
        g.stroke();
        g.globalAlpha = 1;
        g.lineWidth = 1;
        g.font = '10px "JetBrains Mono", monospace';
        g.fillStyle = col;
        g.textAlign = 'left';
        g.textBaseline = 'bottom';
        g.fillText(`${tag} ${fp(z.p)}${z.touch > 1 ? ' ×' + z.touch : ''}`, leftLabelX, y - 5);
      };
      X.above.forEach((z) => drawSR(z, C.down, 'R'));
      X.below.forEach((z) => drawSR(z, C.up, 'S'));
    }

    // Major Volatility & Untouched-Liquidity Breakout Levels
    if (!isClean && st.majorVolLevelsOn && ML && ML.n === n && ML.levels.length > 0) {
      const xr = W - padR;
      const placedBoxes: { y0: number; y1: number }[] = [];
      const minimalOnly = Boolean(st.majorVolHideText);

      for (const lv of ML.levels) {
        const yLvl = yOf(lv.price);
        if (yLvl < pTop - 16 || yLvl > pTop + pH + 16) continue;

        const isBreakout = lv.liqState === 'untouched_breakout';
        const baseCol = isBreakout
          ? lv.trendAligned
            ? lv.side === 'res'
              ? '#f59e0b'
              : '#a855f7'
            : C.acc
          : lv.side === 'res'
            ? C.down
            : C.up;

        // Shaded ATR volatility band around the major level (hidden in minimal line + value mode)
        if (!minimalOnly) {
          const yTop = Math.max(pTop, yOf(lv.zoneHigh));
          const yBot = Math.min(pTop + pH, yOf(lv.zoneLow));
          if (yBot > yTop) {
            g.fillStyle = baseCol;
            g.globalAlpha = isBreakout ? 0.11 : 0.06;
            g.fillRect(0, yTop, xr, yBot - yTop);
          }
        }

        // Major horizontal level line
        g.globalAlpha = isBreakout ? 0.92 : 0.72;
        g.strokeStyle = baseCol;
        g.lineWidth = isBreakout ? 2 : 1.4;
        g.setLineDash(isBreakout ? [] : [6, 4]);
        g.beginPath();
        g.moveTo(0, Math.round(yLvl) + 0.5);
        g.lineTo(xr, Math.round(yLvl) + 0.5);
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;
        g.lineWidth = 1;

        // Mark untouched-liquidity reversal candle if visible on screen (hidden in minimal line + value mode)
        if (
          !minimalOnly &&
          lv.reversalIdx != null &&
          lv.reversalPrice != null &&
          lv.reversalIdx >= i0 - 1 &&
          lv.reversalIdx <= i1 + 1
        ) {
          const rx = xOf(lv.reversalIdx);
          const ry = yOf(lv.reversalPrice);
          if (rx >= 4 && rx <= xr - 4 && ry >= pTop + 6 && ry <= pTop + pH - 6) {
            g.fillStyle = baseCol;
            g.beginPath();
            g.arc(rx, ry, 4, 0, Math.PI * 2);
            g.fill();
            g.strokeStyle = C.bg;
            g.lineWidth = 1.25;
            g.stroke();

            const revTag = lv.trendAligned ? 'REV · Liq Intact' : 'REV · Unswept';
            g.font = '600 9.5px "JetBrains Mono", monospace';
            const rw = Math.ceil(g.measureText(revTag).width + 10);
            const rh = 14;
            const rbx = clamp(rx - rw / 2, 4, Math.max(4, xr - rw - 4));
            const rby = lv.side === 'res' ? Math.max(pTop + 4, ry - 20) : Math.min(pTop + pH - rh - 4, ry + 8);
            g.beginPath();
            g.roundRect(rbx, rby, rw, rh, 3);
            g.fillStyle = rgba(C.bg, 0.92);
            g.fill();
            g.strokeStyle = rgba(baseCol, 0.85);
            g.lineWidth = 1;
            g.stroke();
            g.fillStyle = baseCol;
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText(revTag, rbx + rw / 2, rby + rh / 2 + 0.5);
          }
        }

        // Left-aligned Major Level Value Mark (positioned beside inside-left axis, keeps live right-side candles clear)
        g.font = '600 10px "JetBrains Mono", monospace';
        const pillText = minimalOnly ? fp(lv.price) : lv.shortLabel;
        const tw = Math.ceil(g.measureText(pillText).width + 10);
        const bh = 16;
        const bx = leftLabelX;
        let by = clamp(
          minimalOnly ? yLvl - bh / 2 : lv.side === 'res' ? yLvl - bh - 3 : yLvl + 3,
          pTop + 3,
          Math.max(pTop + 3, pTop + pH - bh - 3)
        );
        // Nudge vertically if colliding with another Major Level pill
        for (let stepTry = 0; stepTry < 4; stepTry++) {
          const hit = placedBoxes.some((b) => !(by + bh + 2 < b.y0 || by - 2 > b.y1));
          if (!hit) break;
          by = clamp(
            lv.side === 'res' ? by - (bh + 3) : by + (bh + 3),
            pTop + 3,
            Math.max(pTop + 3, pTop + pH - bh - 3)
          );
        }
        placedBoxes.push({ y0: by, y1: by + bh });

        g.beginPath();
        g.roundRect(bx, by, tw, bh, 3);
        g.fillStyle = rgba(C.bg, 0.92);
        g.fill();
        g.strokeStyle = rgba(baseCol, isBreakout ? 0.95 : 0.7);
        g.lineWidth = isBreakout ? 1.25 : 1;
        g.stroke();

        g.fillStyle = baseCol;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(pillText, bx + tw / 2, by + bh / 2 + 0.5);
      }

      // Virtual Trade Overlay (0.01 lot · SL = min($3, Calc SL) · Above & Below Targets)
      const focusLv =
        (selLvlId ? ML.levels.find((l) => l.id === selLvlId) : null) ||
        ML.topBreakoutCandidate ||
        ML.levels[0];
      if (focusLv) {
        const plan = buildLevelVirtualTradePlan({
          level: focusLv,
          majorLevels: ML,
          sym: latestRef.current.sym,
          src: latestRef.current.src,
          extraStats: X,
          lotSize: 0.01,
          maxRiskUsd: 3,
        });
        const recSlPrice =
          plan.recommendedSide === 'LONG' ? plan.above.stopLoss : plan.below.stopLoss;
        const slTag = plan.slMode === 'CAPPED_3USD' ? '$3 Cap SL' : 'Calc SL';
        const guides: { price: number; color: string; label: string; dash: number[] }[] = [
          {
            price: plan.above.target1,
            color: C.up,
            label: minimalOnly
              ? fp(plan.above.target1)
              : `ABOVE T1 ${fp(plan.above.target1)} · +$${plan.above.rewardT1Usd.toFixed(2)} (${plan.above.rr1}R)`,
            dash: [4, 3],
          },
          {
            price: plan.below.target1,
            color: C.down,
            label: minimalOnly
              ? fp(plan.below.target1)
              : `BELOW T1 ${fp(plan.below.target1)} · +$${plan.below.rewardT1Usd.toFixed(2)} (${plan.below.rr1}R)`,
            dash: [4, 3],
          },
          {
            price: recSlPrice,
            color: '#f97316',
            label: minimalOnly
              ? fp(recSlPrice)
              : `0.01L ${slTag} ${fp(recSlPrice)} · -$${plan.appliedRiskUsd.toFixed(2)}`,
            dash: [2, 3],
          },
        ];

        g.font = '600 9.5px "JetBrains Mono", monospace';
        for (const gd of guides) {
          const gy = yOf(gd.price);
          if (gy < pTop + 4 || gy > pTop + pH - 4) continue;
          const gyLine = Math.round(gy) + 0.5;
          g.save();
          g.globalAlpha = 0.85;
          g.strokeStyle = gd.color;
          g.lineWidth = 1.2;
          g.setLineDash(gd.dash);
          g.beginPath();
          g.moveTo(0, gyLine);
          g.lineTo(xr, gyLine);
          g.stroke();
          g.setLineDash([]);

          const tw = Math.ceil(g.measureText(gd.label).width + 10);
          const bh = 15;
          const bx = leftLabelX;
          let by = clamp(
            minimalOnly ? gy - bh / 2 : gy - bh - 2,
            pTop + 3,
            Math.max(pTop + 3, pTop + pH - bh - 3)
          );
          for (let stepTry = 0; stepTry < 4; stepTry++) {
            const hit = placedBoxes.some((b) => !(by + bh + 2 < b.y0 || by - 2 > b.y1));
            if (!hit) break;
            by = clamp(by + bh + 3, pTop + 3, Math.max(pTop + 3, pTop + pH - bh - 3));
          }
          placedBoxes.push({ y0: by, y1: by + bh });

          g.globalAlpha = 1;
          g.beginPath();
          g.roundRect(bx, by, tw, bh, 3);
          g.fillStyle = rgba(C.bg, 0.92);
          g.fill();
          g.strokeStyle = rgba(gd.color, 0.85);
          g.lineWidth = 1;
          g.stroke();
          g.fillStyle = gd.color;
          g.textAlign = 'left';
          g.textBaseline = 'middle';
          g.fillText(gd.label, bx + 5, by + bh / 2 + 0.5);
          g.restore();
        }
      }
      g.lineWidth = 1;
    }

    // Parabolic SAR dot overlay (avoids vertical reversal jumps in line series)
    if (st.showPSAR && pInd) {
      const rDot = clamp(slot * 0.24, 1.8, 3.2);
      for (let i = i0; i <= i1; i++) {
        const pv = pInd.psar[i];
        if (pv == null || !Number.isFinite(pv)) continue;
        const x = xOf(i);
        const y = yOf(pv);
        if (x < -4 || x > W - padR + 4 || y < pTop || y > pTop + pH) continue;
        g.fillStyle = pInd.psarDir[i] === 1 ? C.up : C.down;
        g.beginPath();
        g.arc(x, y, rDot, 0, Math.PI * 2);
        g.fill();
      }
    }

    // Standard Daily Floor Pivot Points (P, R1, R2, S1, S2)
    if (st.showPivots && pInd?.pivots) {
      const pv = pInd.pivots;
      const pvList: [string, number, string][] = [
        ['R2', pv.r2, C.down],
        ['R1', pv.r1, C.down],
        ['P', pv.p, C.acc],
        ['S1', pv.s1, C.up],
        ['S2', pv.s2, C.up],
      ];
      g.font = '10px "JetBrains Mono", monospace';
      g.textAlign = 'right';
      g.textBaseline = 'bottom';
      for (const [tag, price, col] of pvList) {
        const y = Math.round(yOf(price)) + 0.5;
        if (y < pTop + 4 || y > pTop + pH - 4) continue;
        g.globalAlpha = tag === 'P' ? 0.78 : 0.52;
        g.strokeStyle = col;
        g.lineWidth = tag === 'P' ? 1.25 : 1;
        g.setLineDash(tag === 'P' ? [6, 3] : [3, 4]);
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(W - padR, y);
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 0.9;
        g.fillStyle = col;
        g.fillText(`${tag} ${fp(price)}`, W - padR - 6, y - 2);
      }
      g.globalAlpha = 1;
      g.lineWidth = 1;
    }

    // High / Low & Open Reference Levels (24h, Today Open H/L, Week/Month H/L, Prev Periods, Larger TF Candle H/L)
    const placedDayBoxes: { y0: number; y1: number }[] = [];
    let chg24hLeftBox: CanvasRectBox | null = null;
    const hasAnyRefLevels = Boolean(
      refVisible &&
        ((st.dayLevelsOn !== false && dayLevels) ||
          todayOpenRange ||
          weekLevels ||
          monthLevels ||
          htfLevels ||
          prevDayLevels ||
          prevWeekLevels ||
          prevMonthLevels ||
          prevHtfLevels)
    );
    if (hasAnyRefLevels) {
      const xr = W - padR;
      const isIntraday =
        latestRef.current.tf !== '1d' &&
        latestRef.current.tf !== '1wk' &&
        latestRef.current.tf !== '1w' &&
        latestRef.current.tf !== '1M';
      let dayStartX = -1;
      let reservedBottomLabelBox: { x0: number; x1: number; y0: number } | null = null;

      // Optional Larger TF Candle Body Shading + HTF Open + 50% Midpoints
      if (showMidAndBody) {
        if (htfLevels && Number.isFinite(htfLevels.open) && Number.isFinite(lastBar.c)) {
          const yOpenRaw = lw.main.priceToCoordinate(htfLevels.open);
          const yCloseRaw = lw.main.priceToCoordinate(lastBar.c);
          if (
            yOpenRaw != null &&
            yCloseRaw != null &&
            Number.isFinite(yOpenRaw) &&
            Number.isFinite(yCloseRaw)
          ) {
            const topY = Math.max(pTop, Math.min(yOpenRaw, yCloseRaw));
            const botY = Math.min(pTop + pH, Math.max(yOpenRaw, yCloseRaw));
            if (botY > topY + 1) {
              g.save();
              g.fillStyle = lastBar.c >= htfLevels.open ? C.up : C.down;
              g.globalAlpha = isDarkTheme ? 0.065 : 0.055;
              g.fillRect(0, topY, xr, botY - topY);
              g.restore();
            }
          }
          if (yOpenRaw != null && Number.isFinite(yOpenRaw) && yOpenRaw >= pTop + 2 && yOpenRaw <= pTop + pH - 2) {
            const yO = Math.round(yOpenRaw) + 0.5;
            g.save();
            g.strokeStyle = htfCol;
            g.globalAlpha = 0.6;
            g.lineWidth = 1;
            g.setLineDash([2, 4]);
            g.beginPath();
            g.moveTo(0, yO);
            g.lineTo(xr, yO);
            g.stroke();
            g.setLineDash([]);
            g.font = '700 9.5px "JetBrains Mono", monospace';
            g.fillStyle = htfCol;
            g.textAlign = 'right';
            g.textBaseline = 'bottom';
            g.globalAlpha = 0.85;
            g.fillText(`${htfLevels.label}O`, xr - 6, yO - 2);
            g.restore();
          }
        }

        const midCandidates: { price: number; tag: string; color: string }[] = [];
        if (htfLevels) {
          midCandidates.push({
            price: (htfLevels.high + htfLevels.low) / 2,
            tag: `${htfLevels.label} 50%`,
            color: htfCol,
          });
        }
        if (weekLevels) {
          midCandidates.push({
            price: (weekLevels.high + weekLevels.low) / 2,
            tag: 'WK 50%',
            color: weekCol,
          });
        }
        if (monthLevels) {
          midCandidates.push({
            price: (monthLevels.high + monthLevels.low) / 2,
            tag: 'MO 50%',
            color: monthCol,
          });
        }
        if (todayOpenRange) {
          midCandidates.push({
            price: (todayOpenRange.high + todayOpenRange.low) / 2,
            tag: 'DAY 50%',
            color: todayHLCol,
          });
        } else if (
          dayLevels &&
          !htfLevels &&
          !weekLevels &&
          !monthLevels
        ) {
          midCandidates.push({
            price: (dayLevels.high24h + dayLevels.low24h) / 2,
            tag: `${dayLevels.label24h} 50%`,
            color: levelInkCol,
          });
        }

        for (const m of midCandidates) {
          if (!Number.isFinite(m.price)) continue;
          const yMid = lw.main.priceToCoordinate(m.price);
          if (yMid == null || !Number.isFinite(yMid) || yMid < pTop + 4 || yMid > pTop + pH - 4) continue;
          const yL = Math.round(yMid) + 0.5;
          g.save();
          g.strokeStyle = m.color;
          g.globalAlpha = 0.45;
          g.lineWidth = 1;
          g.setLineDash([2, 4]);
          g.beginPath();
          g.moveTo(0, yL);
          g.lineTo(xr, yL);
          g.stroke();
          g.setLineDash([]);
          g.font = '700 9px "JetBrains Mono", monospace';
          g.fillStyle = m.color;
          g.textAlign = 'right';
          g.textBaseline = 'bottom';
          g.globalAlpha = 0.8;
          g.fillText(m.tag, xr - 6, yL - 2);
          g.restore();
        }
      }

      if (todayOpenRange && isIntraday && todayOpenRange.startIdx >= 0) {
        const vx = xOf(todayOpenRange.startIdx);
        if (vx >= 0 && vx <= xr) {
          dayStartX = vx;
          const toLine = refLines.find((r) => r.shortTag === 'TO');
          if (toLine) toLine.anchorX = vx;
          const xLine = Math.round(vx) + 0.5;
          g.save();
          g.strokeStyle = todayOpenDynamicCol;
          g.globalAlpha = 0.55;
          g.lineWidth = 1.1;
          g.setLineDash([2, 4]);
          g.beginPath();
          g.moveTo(xLine, pTop);
          g.lineTo(xLine, pTop + pH);
          g.stroke();
          g.setLineDash([]);

          const tp = timeParts(todayOpenRange.startTime);
          const timeTag = isCryptoChart
            ? `${pad2(new Date(todayOpenRange.startTime).getUTCHours())}:${pad2(new Date(todayOpenRange.startTime).getUTCMinutes())}Z`
            : `${pad2(tp.hour)}:${pad2(tp.minute)}`;
          g.font = '600 9.5px "JetBrains Mono", monospace';
          const btw = Math.ceil(g.measureText(timeTag).width + 10);
          const bh = 15;
          const btx = clamp(vx - btw / 2, leftLabelX + 4, Math.max(leftLabelX + 4, xr - btw - 4));
          const bty = Math.max(pTop + 4, pTop + pH - bh - 4);
          reservedBottomLabelBox = { x0: btx, x1: btx + btw, y0: bty };
          g.globalAlpha = 1;
          g.beginPath();
          g.roundRect(btx, bty, btw, bh, 3);
          g.fillStyle = rgba(C.bg, 0.9);
          g.fill();
          g.strokeStyle = rgba(todayOpenDynamicCol, 0.75);
          g.lineWidth = 1;
          g.stroke();
          g.fillStyle = todayOpenDynamicCol;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(timeTag, btx + btw / 2, bty + bh / 2 + 0.5);
          g.restore();
        }
      }

      const offscreenAbove: { shortTag: string; price: number; color: string }[] = [];
      const offscreenBelow: { shortTag: string; price: number; color: string }[] = [];

      for (const dl of refLines) {
        if (!Number.isFinite(dl.price)) continue;
        const yCoord = lw.main.priceToCoordinate(dl.price);
        const yValid = yCoord != null && Number.isFinite(yCoord);
        if (!yValid || yCoord < pTop + 2 || yCoord > pTop + pH - 2) {
          if (showOffscreenBadges) {
            const isAbove = yValid ? yCoord < pTop + 2 : dl.price >= lastBar.c;
            if (isAbove) {
              offscreenAbove.push({ shortTag: dl.shortTag, price: dl.price, color: dl.color });
            } else {
              offscreenBelow.push({ shortTag: dl.shortTag, price: dl.price, color: dl.color });
            }
          }
          continue;
        }
        const yRaw = yCoord;
        const yLine = Math.round(yRaw) + 0.5;

        g.save();
        g.globalAlpha = 0.95;
        g.strokeStyle = dl.color;
        g.lineWidth = dl.width;
        g.setLineDash(dl.dash);
        g.beginPath();
        g.moveTo(Math.round(leftLabelX + 3) + 0.5, yLine);
        g.lineTo(xr, yLine);
        g.stroke();
        g.setLineDash([]);

        if (dl.anchorX >= 0 && dl.anchorX <= xr) {
          g.globalAlpha = 1;
          g.fillStyle = dl.color;
          g.beginPath();
          g.arc(dl.anchorX, yLine, 3.2, 0, Math.PI * 2);
          g.fill();
          g.strokeStyle = C.bg;
          g.lineWidth = 1;
          g.stroke();
        }
        g.restore();
      }

      if (st.dayLevelsOn !== false && dayLevels && dayLevels.chg24hPct != null && Number.isFinite(dayLevels.chg24hPct)) {
        const yCur = yOf(lastBar.c);
        if (yCur >= pTop + 2 && yCur <= pTop + pH - 2) {
          const chgTxt = `${dayLevels.chg24hPct > 0 ? '+' : ''}${dayLevels.chg24hPct.toFixed(2)}%`;
          const chgCol = dayLevels.chg24hPct >= 0 ? C.up : C.down;
          g.save();
          g.font = '700 10px "JetBrains Mono", monospace';
          const tw = Math.ceil(g.measureText(chgTxt).width + 10);
          const bh = 16;
          const bx = Math.min(leftLabelX + 3, Math.max(4, xr - tw - 4));
          const minBy = pTop + 3;
          const maxBy = Math.max(pTop + 3, pTop + pH - bh - 3);
          const baseBy = clamp(yCur - bh / 2, minBy, maxBy);
          let by = baseBy;
          for (let stepTry = 0; stepTry < 16; stepTry++) {
            const hit = placedDayBoxes.some((b) => !(by + bh + 2 < b.y0 || by - 2 > b.y1));
            if (!hit) break;
            const step = Math.floor(stepTry / 2) + 1;
            const dir = stepTry % 2 === 0 ? 1 : -1;
            by = clamp(baseBy + dir * step * (bh + 2), minBy, maxBy);
          }
          placedDayBoxes.push({ y0: by, y1: by + bh });
          chg24hLeftBox = { x0: bx, y0: by, x1: bx + tw, y1: by + bh };

          g.beginPath();
          g.roundRect(bx, by, tw, bh, 3);
          g.fillStyle = chgCol;
          g.fill();

          g.fillStyle = '#ffffff';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(chgTxt, bx + tw / 2, by + bh / 2 + 0.5);
          g.restore();
        }
      }

      // Draw Off-Screen Edge Badges (when zoomed in past active H/L levels)
      if (showOffscreenBadges && (offscreenAbove.length > 0 || offscreenBelow.length > 0)) {
        const paintEdgeStrip = (
          items: { shortTag: string; price: number; color: string }[],
          arrow: '▲' | '▼',
          startY: number,
          growDir: 1 | -1
        ) => {
          if (!items.length) return;
          const sorted = [...items]
            .sort((a, b) => Math.abs(a.price - lastBar.c) - Math.abs(b.price - lastBar.c))
            .slice(0, 6);
          g.save();
          g.font = '700 9.5px "JetBrains Mono", monospace';
          const bh = 15;
          const gap = 4;
          const minX = leftLabelX + 4;
          const maxX = Math.max(minX + 60, xr - 6);
          let curX = minX;
          let curY = startY;
          let rowCount = 0;

          for (const item of sorted) {
            const text = formatOffscreenRefBadge(
              item.shortTag,
              item.price,
              lastBar.c,
              showPctAndBias,
              arrow
            );
            const tw = Math.ceil(g.measureText(text).width + 10);
            if (curX + tw > maxX) {
              rowCount++;
              if (rowCount >= 2) break;
              curX = minX;
              curY += growDir * (bh + 3);
            }
            if (
              arrow === '▼' &&
              reservedBottomLabelBox &&
              curY + bh >= reservedBottomLabelBox.y0 - 2 &&
              curX < reservedBottomLabelBox.x1 + 3 &&
              curX + tw > reservedBottomLabelBox.x0 - 3
            ) {
              curX = reservedBottomLabelBox.x1 + 4;
              if (curX + tw > maxX) {
                curY -= bh + 3;
                curX = minX;
              }
            }
            g.globalAlpha = 0.96;
            g.beginPath();
            g.roundRect(curX, curY, tw, bh, 3);
            g.fillStyle = rgba(C.bg, 0.94);
            g.fill();
            g.strokeStyle = rgba(item.color, 0.85);
            g.lineWidth = 1.1;
            g.stroke();

            g.fillStyle = item.color;
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText(text, curX + tw / 2, curY + bh / 2 + 0.5);
            curX += tw + gap;
          }
          g.restore();
        };

        paintEdgeStrip(offscreenAbove, '▲', pTop + 5, 1);
        paintEdgeStrip(offscreenBelow, '▼', Math.max(pTop + 5, pTop + pH - 20), -1);
      }

      g.lineWidth = 1;
    }

    // Next Support, Next Resistance & Dual Breakout Horizontal Levels
    if (keyLvls.length) {
      drawKeyLevelsOverlay({
        ctx: g,
        levels: keyLvls,
        yOfPrice: yOf,
        plotLeftX: leftLabelX + 3,
        plotRightX: W - padR,
        plotTopY: pTop,
        plotHeight: pH,
        theme: latestRef.current.theme,
        bgColor: C.bg,
        upColor: C.up,
        downColor: C.down,
        skipPlainSR: !isClean && Boolean(st.srOn),
        avoidBoxes: placedDayBoxes,
        drawBadges: false,
      });
    }

    const overlayVolReservedH =
      !isClean && st.volumeUnderlayOn !== false ? Math.round(pH * 0.13) : 14;

    // Current Candle Footprint / Cluster Chart Overlay (10 small levels from Low to High, Sellers × Buyers, Body Box)
    let clusterRect: ZoomBoxRect | null = null;
    if (st.candleClusterOn !== false && n > 0) {
      const curBar = c[n - 1];
      const trades = candleClusterStore.getTradesForCandle(curBar.t);
      const clusterData = computeCandleCluster(curBar, st.candleClusterLevels || 10, trades);
      const curX = xOf(n - 1);
      clusterRect = drawCandleClusterOverlay({
        ctx: g,
        candle: curBar,
        clusterData,
        xOfCurrent: curX,
        yOfPrice: yOf,
        slotWidth: slot,
        plotLeftX: leftLabelX + 2,
        plotRightX: W - padR,
        plotTopY: pTop,
        plotHeight: pH,
        theme: latestRef.current.theme,
        upColor: C.up,
        downColor: C.down,
        bgColor: C.bg,
        compact: W < 800,
        candles: c,
        visibleFromIdx: i0,
        visibleToIdx: i1,
        xOfIdx: xOf,
        volumeReservedH: overlayVolReservedH,
      });
    }

    // Zoomed Lower-Timeframe Live Price Line Chart in blank area inside chart
    let ltfZoomRect: ZoomBoxRect | null = null;
    if (st.lowerTfZoomOn !== false && n > 0) {
      const resolvedLtf = resolveLowerZoomTf(latestRef.current.tf, st.lowerTfZoomTf, latestRef.current.src);
      if (resolvedLtf) {
        const ltfBars =
          ltfCandlesRef.current.key === baseFeedKey && ltfCandlesRef.current.tf === resolvedLtf
            ? ltfCandlesRef.current.bars
            : [];
        const trades = candleClusterStore.getTradesForCandle(c[n - 1].t);
        ltfZoomRect = drawLowerTfZoomOverlay({
          ctx: g,
          candles: c,
          lowerCandles: ltfBars,
          lowerTf: resolvedLtf,
          liveTrades: trades,
          visibleFromIdx: i0,
          visibleToIdx: i1,
          xOfIdx: xOf,
          yOfPrice: yOf,
          slotWidth: slot,
          plotLeftX: leftLabelX + 2,
          plotRightX: W - padR,
          plotTopY: pTop,
          plotHeight: pH,
          theme: latestRef.current.theme,
          upColor: C.up,
          downColor: C.down,
          bgColor: C.bg,
          avoidRects: clusterRect ? [clusterRect] : [],
          volumeReservedH: overlayVolReservedH,
          compact: W < 760,
        });
      }
    }

    // Enclosed Higher-Timeframe Forming Single Candle Overlay in unutilised chart space
    if (st.higherTfCandleOn !== false && n > 0) {
      const resolvedHtf = resolveHigherCandleOverlayTf(
        latestRef.current.tf,
        st.higherTfCandleTf,
        latestRef.current.src
      );
      if (resolvedHtf) {
        const htfBars =
          resolvedHtf === '1d' &&
          dailyCandlesRef.current.key === baseFeedKey &&
          dailyCandlesRef.current.bars.length > 0
            ? dailyCandlesRef.current.bars
            : htfOverlayCandlesRef.current.key === baseFeedKey &&
                htfOverlayCandlesRef.current.tf === resolvedHtf
              ? htfOverlayCandlesRef.current.bars
              : htfCandlesRef.current.key === baseFeedKey &&
                  htfCandlesRef.current.tf === resolvedHtf
                ? htfCandlesRef.current.bars
                : [];
        const avoidList: ZoomBoxRect[] = [];
        if (clusterRect) avoidList.push(clusterRect);
        if (ltfZoomRect) avoidList.push(ltfZoomRect);
        drawHigherTfCandleOverlay({
          ctx: g,
          candles: c,
          htfCandles: htfBars,
          currentTf: latestRef.current.tf,
          higherTf: resolvedHtf,
          src: latestRef.current.src,
          visibleFromIdx: i0,
          visibleToIdx: i1,
          xOfIdx: xOf,
          yOfPrice: yOf,
          slotWidth: slot,
          plotLeftX: leftLabelX + 2,
          plotRightX: W - padR,
          plotTopY: pTop,
          plotHeight: pH,
          theme: latestRef.current.theme,
          upColor: C.up,
          downColor: C.down,
          bgColor: C.bg,
          avoidRects: avoidList,
          volumeReservedH: overlayVolReservedH,
          compact: W < 760,
        });
      }
    }

    // Enhanced Volume Profile (VRVP / Recent 100 / Full History + Buy/Sell Split + VAH/VAL/POC)
    if (!isClean && st.vpOn) {
      const vpRange = st.vpRange || 'visible';
      const vpStyle = st.vpStyle || 'va';
      const vpStart =
        vpRange === 'all' ? 0 : vpRange === 'recent100' ? Math.max(0, n - 100) : i0;
      const vpEnd = vpRange === 'visible' ? i1 : n - 1;

      const B = 36;
      let vLo = 1e18;
      let vHi = -1e18;
      for (let i = vpStart; i <= vpEnd; i++) {
        if (c[i].l < vLo) vLo = c[i].l;
        if (c[i].h > vHi) vHi = c[i].h;
      }
      if (vHi <= vLo) vHi = vLo + 1;
      const step = (vHi - vLo) / B;
      const vol = new Array<number>(B).fill(0);
      const buyVol = new Array<number>(B).fill(0);
      const sellVol = new Array<number>(B).fill(0);
      let totVol = 0;

      for (let i = vpStart; i <= vpEnd; i++) {
        const bar = c[i];
        const barRange = bar.h - bar.l;
        const buyFrac =
          barRange > 0
            ? clamp((bar.c - bar.l) / barRange, 0.1, 0.9)
            : bar.c >= bar.o
              ? 0.65
              : 0.35;
        const bLo = Math.min(B - 1, Math.max(0, Math.floor((bar.l - vLo) / step)));
        const bHi = Math.min(B - 1, Math.max(bLo, Math.floor((bar.h - vLo) / step)));
        const spanBins = bHi - bLo + 1;
        const perBin = bar.v / spanBins;
        for (let b = bLo; b <= bHi; b++) {
          vol[b] += perBin;
          buyVol[b] += perBin * buyFrac;
          sellVol[b] += perBin * (1 - buyFrac);
        }
        totVol += bar.v;
      }

      let poc = 0;
      for (let i = 1; i < B; i++) {
        if (vol[i] > vol[poc]) poc = i;
      }
      let L = poc;
      let R = poc;
      let accVol = vol[poc];
      while (accVol < 0.7 * totVol && (L > 0 || R < B - 1)) {
        const up = R < B - 1 ? vol[R + 1] : -1;
        const dn = L > 0 ? vol[L - 1] : -1;
        if (up >= dn) {
          R++;
          accVol += vol[R];
        } else {
          L--;
          accVol += vol[L];
        }
      }

      const maxV = Math.max(1e-9, ...vol);
      const bw2 = Math.min(148, (W - padR) * 0.28);
      const inVA = (k: number) => k >= L && k <= R;

      // Subtle Value Area band shading
      const yVAH = yOf(vLo + (R + 1) * step);
      const yVAL = yOf(vLo + L * step);
      if (yVAL > yVAH && yVAH < pTop + pH && yVAL > pTop) {
        const shadeTop = Math.max(pTop, yVAH);
        const shadeBot = Math.min(pTop + pH, yVAL);
        if (shadeBot > shadeTop) {
          g.fillStyle = C.acc2;
          g.globalAlpha = 0.05;
          g.fillRect(0, shadeTop, W - padR, shadeBot - shadeTop);
        }
      }

      // Draw Volume Profile horizontal bins along right edge
      for (let k = 0; k < B; k++) {
        const yT = yOf(vLo + (k + 1) * step);
        const yB = yOf(vLo + k * step);
        if (yB < pTop || yT > pTop + pH) continue;
        const barH = Math.max(1.5, yB - yT - 1);
        const w = (vol[k] / maxV) * bw2;
        if (vpStyle === 'delta') {
          const wBuy = (buyVol[k] / maxV) * bw2;
          const wSell = (sellVol[k] / maxV) * bw2;
          const alpha = k === poc ? 0.8 : inVA(k) ? 0.5 : 0.28;
          g.globalAlpha = alpha;
          g.fillStyle = C.up;
          g.fillRect(W - padR - w, yT, wBuy, barH);
          g.fillStyle = C.down;
          g.fillRect(W - padR - wSell, yT, wSell, barH);
          if (k === poc) {
            g.globalAlpha = 0.9;
            g.strokeStyle = C.acc;
            g.lineWidth = 1;
            g.strokeRect(W - padR - w, yT, w, barH);
          }
        } else {
          g.fillStyle = k === poc ? C.acc : inVA(k) ? C.e2 : C.mute;
          g.globalAlpha = k === poc ? 0.78 : inVA(k) ? 0.36 : 0.2;
          g.fillRect(W - padR - w, yT, w, barH);
        }
      }
      g.globalAlpha = 1;

      const pocPrice = vLo + (poc + 0.5) * step;
      const valPrice = vLo + L * step;
      const vahPrice = vLo + (R + 1) * step;
      const scopeTag = vpRange === 'all' ? 'ALL' : vpRange === 'recent100' ? '100B' : 'VRVP';

      // Draw VAH & VAL reference lines
      for (const [lvlP, lvlTag] of [
        [vahPrice, 'VAH'],
        [valPrice, 'VAL'],
      ] as const) {
        const yL = yOf(lvlP);
        if (yL >= pTop + 4 && yL <= pTop + pH - 4) {
          g.strokeStyle = rgba(C.acc2, 0.45);
          g.setLineDash([4, 4]);
          g.beginPath();
          g.moveTo(0, yL);
          g.lineTo(W - padR, yL);
          g.stroke();
          g.setLineDash([]);
          g.font = '10px "JetBrains Mono", monospace';
          g.fillStyle = rgba(C.acc2, 0.85);
          g.textAlign = 'left';
          g.textBaseline = lvlTag === 'VAH' ? 'bottom' : 'top';
          g.fillText(`${lvlTag} ${fp(lvlP)}`, leftLabelX, lvlTag === 'VAH' ? yL - 2 : yL + 2);
        }
      }

      // Draw POC horizontal line & crisp readout
      const yP = yOf(pocPrice);
      if (yP >= pTop && yP <= pTop + pH) {
        g.strokeStyle = C.acc;
        g.lineWidth = 1.25;
        g.setLineDash([4, 3]);
        g.beginPath();
        g.moveTo(0, yP);
        g.lineTo(W - padR, yP);
        g.stroke();
        g.setLineDash([]);
        g.lineWidth = 1;
        g.font = '600 10px "JetBrains Mono", monospace';
        g.fillStyle = C.acc;
        g.textAlign = 'left';
        g.textBaseline = 'bottom';
        g.fillText(
          `${scopeTag} POC ${fp(pocPrice)} · VA [${fp(valPrice)} – ${fp(vahPrice)}]`,
          leftLabelX,
          yP - 3
        );
      }
    }

    // Technical Projection lines
    if (!isClean && st.projOn) {
      const levels = projectionLevels(c, r);
      if (levels.length) {
        const x1 = W - padR;
        g.font = '10px "JetBrains Mono", monospace';
        for (const z of levels) {
          const y = yOf(z.p);
          if (y < pTop + 2 || y > pTop + pH - 2) continue;
          const col = z.color === 'up' ? C.up : C.down;
          g.globalAlpha = 0.82;
          g.strokeStyle = col;
          g.lineWidth = 1;
          g.setLineDash([5, 4]);
          g.beginPath();
          g.moveTo(0, y);
          g.lineTo(x1, y);
          g.stroke();
          g.setLineDash([]);
          g.globalAlpha = 1;
          g.fillStyle = C.bg;
          const label = `${z.label} · ${fp(z.p)}`;
          const tw = g.measureText(label).width + 8;
          g.fillRect(Math.max(0, x1 - tw - 4), y - 8, tw, 16);
          g.fillStyle = col;
          g.textAlign = 'right';
          g.textBaseline = 'middle';
          g.fillText(label, x1 - 6, y);
        }
      }
    }

    // Auto-Fibonacci Retracement & Extension Overlay
    if (!isClean && st.autoFibOn) {
      drawAutoFibonacciOverlay({
        ctx: g,
        candles: c,
        i0,
        i1,
        xOf,
        yOf,
        plotLeftX: leftLabelX + 2,
        plotRightX: W - padR,
        plotTopY: pTop,
        plotHeight: pH,
        colors: C,
        formatPrice: fp,
      });
    }

    // On-Chart RSI & MACD Divergence Trendlines & Markers
    if (!isClean && st.divergencesOn && latestRef.current.divSegments.length > 0) {
      drawChartDivergenceOverlay({
        ctx: g,
        segments: latestRef.current.divSegments,
        i0,
        i1,
        xOf,
        yOf,
        plotLeftX: leftLabelX + 2,
        plotRightX: W - padR,
        plotTopY: pTop,
        plotHeight: pH,
        colors: C,
      });
    }

    // On-Chart Price-Volume Divergence Trendlines & Diamond Pivot Callouts
    if (!isClean && st.pvDivOn && latestRef.current.pvDivReport && latestRef.current.pvDivReport.segments.length > 0) {
      drawPriceVolDivergenceOverlay({
        ctx: g,
        segments: latestRef.current.pvDivReport.segments,
        i0,
        i1,
        xOf,
        yOf,
        plotLeftX: leftLabelX + 2,
        plotRightX: W - padR,
        plotTopY: pTop,
        plotHeight: pH,
        colors: C,
      });
    }

    // On-Chart Volume Analysis Overlay (HVN/LVN Liquidity Shelves & Climax/Absorption Bars)
    if (!isClean && st.volAnalysisOn && latestRef.current.chartVolAnalysis) {
      drawChartVolumeOverlay({
        ctx: g,
        analysis: latestRef.current.chartVolAnalysis,
        i0,
        i1,
        xOf,
        yOf,
        plotLeftX: leftLabelX + 2,
        plotRightX: W - padR,
        plotTopY: pTop,
        plotHeight: pH,
        colors: C,
        formatPrice: fp,
      });
    }

    // Quantitative 16-Engine AI Forecast Trajectory & ±1σ Cone (Right Projection Overlay)
    if (!isClean && st.forecastOverlayOn && latestRef.current.chartForecast) {
      drawChartForecastConeOverlay({
        ctx: g,
        forecast: latestRef.current.chartForecast,
        candles: c,
        xOf,
        yOf,
        plotLeftX: leftLabelX + 2,
        plotRightX: W - padR,
        plotTopY: pTop,
        plotHeight: pH,
        slotWidth: slot,
        colors: C,
        formatPrice: fp,
      });
    }

    // User-drawn TradingView drawings (Trend Line, Ray, H-Line, V-Line, Box, Channel, Arrow, Fib, Measure, Long/Short RR, Brush, Text)
    if (drawingsVisible) {
      renderChartDrawings({
        g,
        drawings: savedDrawings,
        draft: channelPendingRef.current ?? draftDrawingRef.current,
        hoveredId: hoveredDrawingIdRef.current,
        isEraser: curTool === 'eraser',
        W,
        padR,
        pTop,
        pH,
        slot,
        lrFrom: lr.from,
        candles: c,
        ts,
        yOf,
        colors: C,
      });
    }
// Candle Pattern Labels Overlay ('Doji', 'Hammer', 'Bull Engulfing', etc.) directly above or below candles
    if (!isClean && st.chartPatternsOn && st.patternLabelsOn && slot >= 3.5) {
      const xr = W - padR;
      const K = st.ctype === 'ha' && ha.length === n ? ha : c;
      let lastPi = -1;
      for (const p of r.patterns) {
        if (patternSelected(p) && p.i > lastPi) lastPi = p.i;
      }

      const candidates: { i: number; p: Pattern; priority: number }[] = [];
      for (let i = i0; i <= i1; i++) {
        const list = (r.byIdx.get(i) || []).filter((p) => {
          if (!patternSelected(p)) return false;
          const isCandle = patternCategory(p) === 'candlestick';
          const floor = isCandle && st.minScore <= 40 ? Math.min(st.minScore, 20) : st.minScore;
          if (p.score < floor) return false;
          if (st.keyOnly && !(i === lastPi || /HH|LL/.test(p.why.sw || ''))) return false;
          return true;
        });
        if (!list.length) continue;
        // Prefer named candle pattern on the bar when tied, or highest score overall
        list.sort((a, b) => b.score - a.score);
        const top = list[0];
        const boost = (hv?.i === i ? 500 : 0) + (sel === i ? 400 : 0) + (i === lastPi ? 80 : 0);
        candidates.push({ i, p: top, priority: top.score + boost });
      }

      candidates.sort((a, b) => b.priority - a.priority || b.i - a.i);

      const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
      const padX = 5;
      const boxH = 15;
      const maxLabels = slot >= 10 ? 32 : slot >= 6 ? 22 : 14;
      let drawnCount = 0;

      g.font = '600 10px "JetBrains Mono", monospace';
      g.textAlign = 'center';
      g.textBaseline = 'middle';

      for (const item of candidates) {
        if (drawnCount >= maxLabels) break;
        const { i, p } = item;
        const bar = K[i];
        if (!bar) continue;
        const cx = xOf(i);
        if (cx < 4 || cx > xr - 4) continue;

        const below = p.dir > 0;
        const anchorY = yOf(below ? bar.l : bar.h);
        if (anchorY < pTop - 10 || anchorY > pTop + pH + 10) continue;

        const text = candleOverlayLabel(p.name);
        const tw = g.measureText(text).width;
        const boxW = Math.ceil(tw + padX * 2);
        const boxLeft = clamp(cx - boxW / 2, 2, Math.max(2, xr - boxW - 2));
        const baseGap = st.swOn ? 14 : 9;

        let chosenY0: number | null = null;
        for (let tier = 0; tier < 3; tier++) {
          const offset = baseGap + tier * (boxH + 3);
          const y0 = below ? anchorY + offset : anchorY - offset - boxH;
          if (y0 < pTop + 2 || y0 + boxH > pTop + pH - 2) continue;
          const x0 = boxLeft;
          const x1 = boxLeft + boxW;
          const y1 = y0 + boxH;
          const collides = placed.some(
            (b) => !(x1 + 3 < b.x0 || x0 - 3 > b.x1 || y1 + 2 < b.y0 || y0 - 2 > b.y1)
          );
          if (!collides) {
            chosenY0 = y0;
            placed.push({ x0, y0, x1, y1 });
            break;
          }
        }
        if (chosenY0 == null) continue;

        const col = p.dir > 0 ? C.up : p.dir < 0 ? C.down : C.acc;
        const stemStart = below ? anchorY + 2 : anchorY - 2;
        const stemEnd = below ? chosenY0 : chosenY0 + boxH;

        // Leader tick connecting candle high/low to the label
        g.strokeStyle = rgba(col, 0.7);
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(cx, stemStart);
        g.lineTo(cx, stemEnd);
        g.stroke();

        // Rounded label container with high-contrast theme backdrop
        const rRad = 3;
        const x = boxLeft;
        const y = chosenY0;
        g.beginPath();
        g.roundRect(x, y, boxW, boxH, rRad);
        g.fillStyle = rgba(C.bg, 0.9);
        g.fill();
        g.strokeStyle = rgba(col, 0.65);
        g.lineWidth = 1;
        g.stroke();

        g.fillStyle = col;
        g.fillText(text, boxLeft + boxW / 2, y + boxH / 2 + 0.5);
        drawnCount++;
      }
      g.globalAlpha = 1;
      g.lineWidth = 1;
    }

    // Selected-Symbol Whale Order Labels on Main Price vs Time Candlestick Chart
    if (!isClean && st.whaleTrackingOn && whales.length > 0 && n > 0) {
      const xr = W - padR;
      const firstT = c[0].t;
      const findBarIdx = (tMs: number): number => {
        if (tMs < firstT) return -1;
        let lo = 0;
        let hi = n - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (c[mid].t <= tMs) lo = mid;
          else hi = mid - 1;
        }
        return lo;
      };

      // Group/pick highest-impact visible whale prints mapped to their execution candle & price
      const visWhales = whales
        .map((w) => ({ w, idx: findBarIdx(w.t) }))
        .filter((x) => x.idx >= i0 && x.idx <= i1)
        .sort((a, b) => b.w.usd - a.w.usd);

      const placedW: { x0: number; y0: number; x1: number; y1: number }[] = [];
      const boxH = 16;
      g.font = '700 9.5px "JetBrains Mono", monospace';

      for (const { w, idx } of visWhales) {
        if (placedW.length >= 16) break;
        const cx = xOf(idx);
        const py = yOf(w.p);
        if (cx < 4 || cx > xr - 4 || py < pTop + 4 || py > pTop + pH - 4) continue;

        const col = w.buy ? C.up : C.down;
        const txt = `W·${w.buy ? 'B' : 'S'} ${w.q.toFixed(2)}`;
        const tw = g.measureText(txt).width;
        const boxW = Math.ceil(tw + 10);
        const boxLeft = clamp(cx - boxW / 2, 2, Math.max(2, xr - boxW - 2));

        // Execution dot directly at exact (candle time, whale execution price)
        g.fillStyle = col;
        g.beginPath();
        g.arc(cx, py, 3.2, 0, Math.PI * 2);
        g.fill();

        const offsets = w.buy ? [10, -26, 28, -44] : [-26, 10, -44, 28];
        let chosenY0: number | null = null;
        for (const dy of offsets) {
          const y0 = py + dy;
          if (y0 < pTop + 2 || y0 + boxH > pTop + pH - 2) continue;
          const x0 = boxLeft;
          const x1 = boxLeft + boxW;
          const y1 = y0 + boxH;
          const collides = placedW.some(
            (b) => !(x1 + 3 < b.x0 || x0 - 3 > b.x1 || y1 + 2 < b.y0 || y0 - 2 > b.y1)
          );
          if (!collides) {
            chosenY0 = y0;
            placedW.push({ x0, y0, x1, y1 });
            break;
          }
        }
        if (chosenY0 == null) continue;

        const stemStart = chosenY0 > py ? py + 3 : py - 3;
        const stemEnd = chosenY0 > py ? chosenY0 : chosenY0 + boxH;
        g.strokeStyle = rgba(col, 0.85);
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(cx, stemStart);
        g.lineTo(cx, stemEnd);
        g.stroke();

        g.beginPath();
        g.roundRect(boxLeft, chosenY0, boxW, boxH, 3);
        g.fillStyle = rgba(C.bg, 0.94);
        g.fill();
        g.strokeStyle = rgba(col, 0.9);
        g.lineWidth = 1.2;
        g.stroke();

        g.fillStyle = col;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(txt, boxLeft + boxW / 2, chosenY0 + boxH / 2 + 0.5);
      }
      g.lineWidth = 1;
    }

    // Net Position & Return badge on the left side of the current price line
    if (latestRef.current.showTradeLines) {
      const openTradesForSym = latestRef.current.simTrades.filter(
        (t) =>
          t.status === 'OPEN' &&
          matchesChartSymbol(t.symbol, t.source, latestRef.current.sym, latestRef.current.src)
      );
      const holdingsForSym = latestRef.current.holdings.filter(
        (h) =>
          h.qty > 0 &&
          matchesChartSymbol(h.symbol, h.source, latestRef.current.sym, latestRef.current.src)
      );
      const netPos = computeNetSymbolPosition(openTradesForSym, holdingsForSym, lastBar.c, 84.5);
      if (netPos) {
        const yCurPos = yOf(lastBar.c);
        const parts = formatNetPositionLineParts(netPos, st.quickTradeShowPnl !== false);
        const leftBadgeNearCur =
          chg24hLeftBox != null &&
          Math.abs((chg24hLeftBox.y0 + chg24hLeftBox.y1) / 2 - yCurPos) < 18;
        const leftAnchorX = leftBadgeNearCur
          ? chg24hLeftBox!.x1 + 4
          : leftLabelX + 4;

        const occupiedBoxes: CanvasRectBox[] = [];
        if (chg24hLeftBox) {
          occupiedBoxes.push(chg24hLeftBox);
        }
        if (clusterRect) {
          occupiedBoxes.push({
            x0: clusterRect.x,
            y0: clusterRect.y,
            x1: clusterRect.x + clusterRect.w,
            y1: clusterRect.y + clusterRect.h,
          });
        }
        if (ltfZoomRect) {
          occupiedBoxes.push({
            x0: ltfZoomRect.x,
            y0: ltfZoomRect.y,
            x1: ltfZoomRect.x + ltfZoomRect.w,
            y1: ltfZoomRect.y + ltfZoomRect.h,
          });
        }
        if (yCurPos >= pTop - 2 && yCurPos <= pTop + pH + 2) {
          const halfBarW = Math.max(2, slot * 0.45);
          for (let ci = i0; ci <= i1; ci++) {
            const bar = c[ci];
            if (!bar) continue;
            const yH = yOf(bar.h);
            const yL = yOf(bar.l);
            const topY = Math.min(yH, yL);
            const botY = Math.max(yH, yL);
            if (botY < yCurPos - 14 || topY > yCurPos + 14) continue;
            const cxBar = xOf(ci);
            occupiedBoxes.push({
              x0: cxBar - halfBarW,
              y0: topY,
              x1: cxBar + halfBarW,
              y1: botY,
            });
          }
          for (const tr of openTradesForSym) {
            const pts = [tr.entryPrice, tr.stopLoss, tr.takeProfit, tr.tp1Price];
            for (const pVal of pts) {
              if (pVal == null || !Number.isFinite(pVal) || pVal <= 0) continue;
              const yLineP = yOf(pVal);
              if (Math.abs(yLineP - yCurPos) < 12) {
                occupiedBoxes.push({
                  x0: leftAnchorX,
                  y0: yLineP - 2,
                  x1: Math.min(W - padR, leftAnchorX + 240),
                  y1: yLineP + 2,
                });
              }
            }
          }
        }

        drawCurrentPricePositionTag({
          ctx: g,
          yCur: yCurPos,
          leftAnchorX,
          plotRightX: Math.max(0, W - padR),
          plotTopY: pTop,
          plotHeight: pH,
          sideTag: parts.sideTag,
          qtyText: parts.qtyText,
          returnText: parts.returnText,
          compactReturnText: parts.compactReturnText,
          netSide: parts.netSide,
          isProfit: parts.isProfit,
          colors: C,
          occupiedBoxes,
          compact: W < 640,
        });
      }
    }

    // Inside-left vertical price axis (ticks, line value badges, live price pill, hover crosshair price badge)
    drawInsideLeftAxis({
      ctx: g,
      plotHeight: pH,
      series: lw.main,
      currentPrice: lastBar.c,
      isUp: lastBar.c >= lastBar.o,
      hoverY: activePointerY,
      formatPrice: fp,
      colors: C,
      layout: leftAxisLayout,
      levelBadges: allAxisBadges,
      maxTicks: clamp(Math.floor(pH / 58), 4, 8),
      fixedStep: safeFixedStep,
    });

    g.restore();

    // Global market session overlays anchored cleanly on the chart X-axis (Tokyo, London, NY, etc.)
    const plotLeftBoundaryX = Math.min(W - padR - 40, leftLabelX + 2);
    const plotRightBoundaryX = Math.max(0, W - padR);
    if (st.sessionAxisOn !== false) {
      if (bgG && st.sessionAxisLinesOn !== false) {
        drawGlobalSessionXAxis({
          ctx: bgG,
          candles: c,
          tf: latestRef.current.tf,
          visibleFromIdx: lr.from,
          visibleToIdx: lr.to,
          slotPx: slot,
          plotLeftX: plotLeftBoundaryX,
          plotRightX: plotRightBoundaryX,
          plotTopY: pTop,
          axisTopY: pH,
          axisBottomY: H,
          xOfLogical: xOf,
          theme: latestRef.current.theme,
          bgColor: C.bg,
          textColor: C.tx,
          mutedColor: C.mute,
          enabledMarkets: st.sessionAxisMarkets,
          showVerticalLines: true,
          layer: 'lines-only',
        });
      }
      drawGlobalSessionXAxis({
        ctx: g,
        candles: c,
        tf: latestRef.current.tf,
        visibleFromIdx: lr.from,
        visibleToIdx: lr.to,
        slotPx: slot,
        plotLeftX: plotLeftBoundaryX,
        plotRightX: plotRightBoundaryX,
        plotTopY: pTop,
        axisTopY: pH,
        axisBottomY: H,
        xOfLogical: xOf,
        theme: latestRef.current.theme,
        bgColor: C.bg,
        textColor: C.tx,
        mutedColor: C.mute,
        enabledMarkets: st.sessionAxisMarkets,
        showVerticalLines: st.sessionAxisLinesOn !== false,
        layer: bgG ? 'axis-only' : 'all',
      });
    }

    // High-Impact macro calendar pins & hover inspection card along the chart timeline
    if (st.macroEventsOn !== false && macroEventsRef.current.length > 0) {
      drawMacroEventOverlay({
        ctx: g,
        candles: c,
        tf: latestRef.current.tf,
        visibleFromIdx: lr.from,
        visibleToIdx: lr.to,
        slotPx: slot,
        plotLeftX: plotLeftBoundaryX,
        plotRightX: plotRightBoundaryX,
        plotTopY: pTop,
        axisTopY: pH,
        xOfLogical: xOf,
        events: macroEventsRef.current,
        theme: latestRef.current.theme,
        bgColor: C.bg,
        textColor: C.tx,
        mutedColor: C.mute,
        pointerX: pointerXRef.current,
        pointerY: activePointerY,
        nowMs: Date.now(),
      });
    }

    // Paint inside-left value axis on each visible lower study pane
    for (let s = 0; s < lw.panes.length; s++) {
      const pState = lw.panes[s];
      const pw = paneWrapRefs.current[s];
      const pcv = paneCvRefs.current[s];
      if (!pcv || !pState.chart || !pState.anchor || !pw || pw.style.display === 'none') continue;
      const pW = pcv.parentElement?.clientWidth || 0;
      const pHeight = pcv.parentElement?.clientHeight || 0;
      if (!pW || !pHeight) continue;
      if (pcv.width !== Math.round(pW * dpr) || pcv.height !== Math.round(pHeight * dpr)) {
        pcv.width = Math.round(pW * dpr);
        pcv.height = Math.round(pHeight * dpr);
        pcv.style.width = pW + 'px';
        pcv.style.height = pHeight + 'px';
      }
      const pg = pcv.getContext('2d');
      if (!pg) continue;
      pg.setTransform(dpr, 0, 0, dpr, 0, 0);
      pg.clearRect(0, 0, pW, pHeight);
      const pPadB = pState.chart.timeScale().height() || 22;
      drawInsideLeftAxis({
        ctx: pg,
        plotHeight: Math.max(20, pHeight - pPadB),
        series: pState.anchor,
        currentPrice: pState.lastVal,
        isUp: pState.isUp,
        hoverY: null,
        formatPrice: paneFmt,
        colors: C,
        explicitLevels: pState.levelVals.length ? pState.levelVals : undefined,
        maxTicks: 3,
      });
    }
  }, [patternSelected, updateMarkers]);

  const scheduleOverlay = useCallback(() => {
    const lw = lwRef.current;
    if (lw.raf) return;
    lw.raf = requestAnimationFrame(drawOverlay);
  }, [drawOverlay]);

  // Repaint overlay when committed drawings, visibility, tool, whale prints, session axis, or symbol key change
  useEffect(() => {
    scheduleOverlay();
  }, [
    currentDrawings,
    showDrawings,
    activeTool,
    whalePrints,
    drawingKey,
    settings.sessionAxisOn,
    settings.sessionAxisLinesOn,
    settings.sessionAxisMarkets,
    settings.macroEventsOn,
    settings.keyLevelsOn,
    settings.dayLevelsOn,
    settings.refLevelsHidden,
    settings.todayOpenLevelsOn,
    settings.weekLevelsOn,
    settings.monthLevelsOn,
    settings.htfCandleLevelsOn,
    settings.htfCandleTf,
    settings.prevDayLevelsOn,
    settings.prevWeekLevelsOn,
    settings.prevMonthLevelsOn,
    settings.prevHtfLevelsOn,
    settings.refOffscreenBadgesOn,
    settings.refMidZoneOn,
    settings.refPctAndBiasOn,
    settings.candleClusterOn,
    settings.candleClusterLevels,
    settings.lowerTfZoomOn,
    settings.lowerTfZoomTf,
    settings.higherTfCandleOn,
    settings.higherTfCandleTf,
    settings.yAxisMode,
    settings.yAxisStep,
    settings.yAxisSpan,
    settings.yAxisGridOn,
    settings.quickTradeShowPnl,
    settings.autoFibOn,
    settings.divergencesOn,
    settings.forecastOverlayOn,
    settings.volAnalysisOn,
    settings.pvDivOn,
    chartForecast,
    divSegments,
    chartVolAnalysis,
    pvDivReport,
    simTrades,
    holdings,
    showTradeLines,
    relevantMacroEvents,
    scheduleOverlay,
  ]);

  // Repaint overlay smoothly whenever live trades arrive for the current candle cluster
  useEffect(() => {
    const unsub = candleClusterStore.subscribe(() => {
      scheduleOverlay();
    });
    return unsub;
  }, [scheduleOverlay]);

  // Fetch daily candles (for Today Open, Week/Month H/L, Prev Day/Week/Month H/L) when enabled
  useEffect(() => {
    if (settings.refLevelsHidden) return;
    const anyHtf = Boolean(settings.htfCandleLevelsOn || settings.prevHtfLevelsOn);
    const resolvedHtf = anyHtf
      ? resolveLargerCandleTf(tf, settings.htfCandleTf, src)
      : '';
    const needDaily = Boolean(
      settings.todayOpenLevelsOn ||
        settings.weekLevelsOn ||
        settings.monthLevelsOn ||
        settings.prevDayLevelsOn ||
        settings.prevWeekLevelsOn ||
        settings.prevMonthLevelsOn ||
        (anyHtf && (resolvedHtf === '1d' || resolvedHtf === '1M'))
    );
    if (!needDaily || !sym || tf === '1d' || src === 'nse') {
      return;
    }
    let alive = true;
    const key = `${sym}|${src}|${dataSource}`;
    const load = async () => {
      try {
        const bars = await loadKlines(sym, '1d', 100, src === 'bn' ? dataSource : src);
        if (!alive || !bars.length) return;
        dailyCandlesRef.current = { key, bars };
        scheduleOverlay();
      } catch {
        // fallback uses active chart candles
      }
    };
    load();
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [
    sym,
    src,
    tf,
    dataSource,
    settings.refLevelsHidden,
    settings.todayOpenLevelsOn,
    settings.weekLevelsOn,
    settings.monthLevelsOn,
    settings.prevDayLevelsOn,
    settings.prevWeekLevelsOn,
    settings.prevMonthLevelsOn,
    settings.htfCandleLevelsOn,
    settings.prevHtfLevelsOn,
    settings.htfCandleTf,
    scheduleOverlay,
  ]);

  // Fetch larger timeframe candle (when Larger TF or Prev Larger TF Candle H/L enabled)
  useEffect(() => {
    if (settings.refLevelsHidden || (!settings.htfCandleLevelsOn && !settings.prevHtfLevelsOn) || !sym) return;
    const resolved = resolveLargerCandleTf(tf, settings.htfCandleTf, src);
    if (!resolved || resolved === tf || resolved === '1d' || resolved === '1M') return;
    if (src === 'nse' && resolved !== '1wk') return;

    const fetchTf = resolved === '4h' && src === 'yf' ? '1h' : resolved;
    const limit = resolved === '4h' && src === 'yf' ? 40 : 12;
    let alive = true;
    const key = `${sym}|${src}|${dataSource}`;
    const load = async () => {
      try {
        const bars = await loadKlines(sym, fetchTf, limit, src === 'bn' ? dataSource : src);
        if (!alive || !bars.length) return;
        htfCandlesRef.current = { key, tf: resolved, bars };
        scheduleOverlay();
      } catch {
        // fallback uses active chart candles
      }
    };
    load();
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [
    sym,
    src,
    tf,
    dataSource,
    settings.refLevelsHidden,
    settings.htfCandleLevelsOn,
    settings.prevHtfLevelsOn,
    settings.htfCandleTf,
    scheduleOverlay,
  ]);

  // Fetch lower timeframe candles for the Live Price Zoom Line inset
  useEffect(() => {
    if (settings.lowerTfZoomOn === false || !sym) return;
    const resolvedLtf = resolveLowerZoomTf(tf, settings.lowerTfZoomTf, src);
    if (!resolvedLtf) {
      ltfCandlesRef.current = { key: '', tf: '', bars: [] };
      scheduleOverlay();
      return;
    }

    let alive = true;
    const key = `${sym}|${src}|${dataSource}`;
    const load = async () => {
      try {
        const bars = await loadKlines(sym, resolvedLtf, 72, src === 'bn' ? dataSource : src);
        if (!alive || !bars.length) return;
        ltfCandlesRef.current = { key, tf: resolvedLtf, bars };
        scheduleOverlay();
      } catch {
        // gracefully keep live ticks / active bars fallback
      }
    };
    load();
    const refreshMs = resolvedLtf === '1s' ? 10_000 : resolvedLtf === '1m' ? 20_000 : 35_000;
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, refreshMs);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [
    sym,
    src,
    tf,
    dataSource,
    settings.lowerTfZoomOn,
    settings.lowerTfZoomTf,
    scheduleOverlay,
  ]);

  // Fetch higher timeframe candles for the enclosed HTF Forming Candle overlay
  useEffect(() => {
    if (settings.higherTfCandleOn === false || !sym) return;
    const resolvedHtf = resolveHigherCandleOverlayTf(tf, settings.higherTfCandleTf, src);
    if (!resolvedHtf || resolvedHtf === tf) {
      htfOverlayCandlesRef.current = { key: '', tf: '', bars: [] };
      scheduleOverlay();
      return;
    }
    if (src === 'nse' && !['1d', '1wk', '1M'].includes(resolvedHtf)) return;

    const fetchTf = resolvedHtf === '4h' && src === 'yf' ? '1h' : resolvedHtf;
    const limit = resolvedHtf === '4h' && src === 'yf' ? 48 : 24;
    let alive = true;
    const key = `${sym}|${src}|${dataSource}`;
    const load = async () => {
      try {
        const bars = await loadKlines(sym, fetchTf, limit, src === 'bn' ? dataSource : src);
        if (!alive || !bars.length) return;
        htfOverlayCandlesRef.current = { key, tf: resolvedHtf, bars };
        scheduleOverlay();
      } catch {
        // fallback aggregates directly from active chart candles
      }
    };
    load();
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [
    sym,
    src,
    tf,
    dataSource,
    settings.higherTfCandleOn,
    settings.higherTfCandleTf,
    scheduleOverlay,
  ]);

  // Subscribe to WebSocket 24h miniTicker stats so 24h High & Low lines stay synced in real time
  useEffect(() => {
    bnTickerRef.current = null;
    scheduleOverlay();
    if (src !== 'bn' || !sym) {
      return;
    }
    const cleanSym = sym.trim().toUpperCase();
    return subscribeMiniTickers((snap) => {
      const next = snap.get(cleanSym, dataSource) || null;
      const prev = bnTickerRef.current;
      const changed =
        (!prev && next) ||
        (prev && !next) ||
        (prev &&
          next &&
          (prev.symbol !== next.symbol ||
            prev.high24h !== next.high24h ||
            prev.low24h !== next.low24h ||
            prev.open24h !== next.open24h));
      bnTickerRef.current = next;
      if (changed) scheduleOverlay();
    });
  }, [src, sym, dataSource, scheduleOverlay]);

  // Clear active draft if symbol/timeframe changes
  useEffect(() => {
    draftDrawingRef.current = null;
    channelPendingRef.current = null;
    drawingOriginRef.current = null;
    hoveredDrawingIdRef.current = null;
    setTextPopover(null);
    setChannelStepTwo(false);
  }, [drawingKey]);

  // Support Shift+drag shortcut for quick Fib & Escape to cancel drawing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftHeld(true);
      if (e.key === 'Escape') {
        if (draftDrawingRef.current || channelPendingRef.current) {
          draftDrawingRef.current = null;
          channelPendingRef.current = null;
          drawingOriginRef.current = null;
          setChannelStepTwo(false);
          scheduleOverlay();
        }
        setTextPopover(null);
        setActiveTool('none');
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftHeld(false);
    };
    const onBlur = () => setShiftHeld(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [scheduleOverlay]);

  const pointToChartCoords = useCallback((clientX: number, clientY: number, clampToPlot: boolean) => {
    const lw = lwRef.current;
    const cv = cvRef.current;
    if (!lw.chart || !lw.main || !cv) return null;
    const rect = cv.getBoundingClientRect();
    const padR = lw.chart.priceScale('right').width() || 0;
    const padB = lw.chart.timeScale().height() || 26;
    const plotW = Math.max(1, rect.width - padR);
    const plotH = Math.max(1, rect.height - padB);
    let x = clientX - rect.left;
    let y = clientY - rect.top;
    if (!clampToPlot && (x < 0 || x > plotW || y < 0 || y > plotH)) return null;
    x = clamp(x, 0, plotW);
    y = clamp(y, 0, plotH);
    const logical = lw.chart.timeScale().coordinateToLogical(x);
    const price = lw.main.coordinateToPrice(y);
    if (logical == null || !Number.isFinite(logical) || price == null || !Number.isFinite(price)) {
      return null;
    }
    return { x, y, logical, price, plotW, plotH };
  }, []);

  const hitTestAtPoint = useCallback((px: number, py: number) => {
    const lw = lwRef.current;
    const cv = cvRef.current;
    if (!lw.chart || !lw.main || !cv) return null;
    const ts = lw.chart.timeScale();
    const lr = ts.getVisibleLogicalRange();
    if (!lr) return null;
    const padR = lw.chart.priceScale('right').width() || 0;
    const padB = ts.height() || 26;
    const W = cv.parentElement?.clientWidth || cv.clientWidth;
    const H = cv.parentElement?.clientHeight || cv.clientHeight;
    const xr = W - padR;
    const pH = H - padB;
    const slot = (W - padR) / Math.max(1, lr.to - lr.from + 1);
    const xAtLogical = (l: number) => {
      const coord = ts.logicalToCoordinate(l as any);
      return coord != null ? coord : (l - lr.from) * slot;
    };
    const yOf = (p: number) => {
      const y = lw.main!.priceToCoordinate(p);
      return y ?? 0;
    };
    return hitTestDrawing(px, py, latestRef.current.drawings, xAtLogical, yOf, xr, 0, pH);
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0) return;
      if (replayPickMode) {
        const totalBars = latestRef.current.candles.length;
        if (!totalBars) return;
        const pt = pointToChartCoords(e.clientX, e.clientY, true);
        if (!pt) return;
        e.preventDefault();
        e.stopPropagation();
        const cutCount = clamp(
          Math.round(pt.logical) + 1,
          Math.min(20, totalBars),
          totalBars
        );
        onReplayCutAt?.(cutCount);
        return;
      }
      if (activeTool === 'none' && !e.shiftKey) return;
      if (!latestRef.current.candles.length) return;
      const pt = pointToChartCoords(e.clientX, e.clientY, false);
      if (!pt) return;
      e.preventDefault();
      e.stopPropagation();

      // Auto-unhide drawings when user starts drawing
      if (activeTool !== 'eraser' && !latestRef.current.showDrawings) {
        setShowDrawings(true);
      }

      // If finishing 2-step Parallel Channel width placement
      if (channelPendingRef.current) {
        const ch = {
          ...channelPendingRef.current,
          channelOffsetPrice: pt.price - channelPendingRef.current.startPrice,
        };
        channelPendingRef.current = null;
        setChannelStepTwo(false);
        setDrawingsByKey((prev) => ({
          ...prev,
          [drawingKey]: [...(prev[drawingKey] || []), ch],
        }));
        setActiveTool('none');
        scheduleOverlay();
        return;
      }

      const toolToUse = activeTool === 'none' && e.shiftKey ? 'fib' : activeTool;

      if (toolToUse === 'eraser') {
        const hit = hitTestAtPoint(pt.x, pt.y);
        if (hit) {
          hoveredDrawingIdRef.current = null;
          setDrawingsByKey((prev) => ({
            ...prev,
            [drawingKey]: (prev[drawingKey] || []).filter((d) => d.id !== hit.id),
          }));
          scheduleOverlay();
        }
        return;
      }

      if (toolToUse === 'text') {
        setTextPopover({
          x: pt.x,
          y: pt.y,
          logical: pt.logical,
          price: pt.price,
          value: '',
        });
        return;
      }

      if (toolToUse === 'hline' || toolToUse === 'vline') {
        const instantItem: ChartDrawingItem = {
          id: ++drawingSeqRef.current,
          type: toolToUse,
          startLogical: pt.logical,
          startPrice: pt.price,
          endLogical: pt.logical,
          endPrice: pt.price,
          color: drawColor,
        };
        setDrawingsByKey((prev) => ({
          ...prev,
          [drawingKey]: [...(prev[drawingKey] || []), instantItem],
        }));
        setActiveTool('none');
        scheduleOverlay();
        return;
      }

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      drawingOriginRef.current = { x: pt.x, y: pt.y, pointerId: e.pointerId };

      draftDrawingRef.current = {
        id: ++drawingSeqRef.current,
        type: toolToUse as Exclude<ChartDrawingTool, 'none' | 'eraser'>,
        startLogical: pt.logical,
        startPrice: pt.price,
        endLogical: pt.logical,
        endPrice: pt.price,
        channelOffsetPrice: toolToUse === 'channel' ? 0 : undefined,
        brushPoints: toolToUse === 'brush' ? [{ logical: pt.logical, price: pt.price }] : undefined,
        color: drawColor,
      };
      scheduleOverlay();
    },
    [activeTool, drawColor, drawingKey, hitTestAtPoint, onReplayCutAt, pointToChartCoords, replayPickMode, scheduleOverlay]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const pt = pointToChartCoords(e.clientX, e.clientY, true);
      if (!pt) return;
      pointerXRef.current = pt.x;
      pointerYRef.current = pt.y;

      if (channelPendingRef.current) {
        e.preventDefault();
        e.stopPropagation();
        channelPendingRef.current = {
          ...channelPendingRef.current,
          channelOffsetPrice: pt.price - channelPendingRef.current.startPrice,
        };
        scheduleOverlay();
        return;
      }

      if (activeTool === 'eraser' && !draftDrawingRef.current) {
        const hit = hitTestAtPoint(pt.x, pt.y);
        const nextId = hit ? hit.id : null;
        if (hoveredDrawingIdRef.current !== nextId) {
          hoveredDrawingIdRef.current = nextId;
          scheduleOverlay();
        }
        return;
      }

      if (!draftDrawingRef.current) return;
      e.preventDefault();
      e.stopPropagation();

      if (draftDrawingRef.current.type === 'brush') {
        const pts = draftDrawingRef.current.brushPoints || [];
        draftDrawingRef.current = {
          ...draftDrawingRef.current,
          endLogical: pt.logical,
          endPrice: pt.price,
          brushPoints: [...pts, { logical: pt.logical, price: pt.price }],
        };
      } else {
        draftDrawingRef.current = {
          ...draftDrawingRef.current,
          endLogical: pt.logical,
          endPrice: pt.price,
        };
      }
      scheduleOverlay();
    },
    [activeTool, hitTestAtPoint, pointToChartCoords, scheduleOverlay]
  );

  const finishPointerDrag = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>, commit: boolean) => {
      const origin = drawingOriginRef.current;
      const draft = draftDrawingRef.current;
      if (!origin || !draft) return;
      try {
        if (e.currentTarget.hasPointerCapture(origin.pointerId)) {
          e.currentTarget.releasePointerCapture(origin.pointerId);
        }
      } catch {
        // ignore
      }
      const pt = pointToChartCoords(e.clientX, e.clientY, true);
      const finalDraft = pt
        ? {
            ...draft,
            endLogical: pt.logical,
            endPrice: pt.price,
            brushPoints:
              draft.type === 'brush'
                ? [...(draft.brushPoints || []), { logical: pt.logical, price: pt.price }]
                : draft.brushPoints,
          }
        : draft;
      const moved = pt ? Math.hypot(pt.x - origin.x, pt.y - origin.y) : 0;
      draftDrawingRef.current = null;
      drawingOriginRef.current = null;

      if (commit && moved >= 4) {
        if (finalDraft.type === 'channel') {
          // Enter step 2 of Parallel Channel: move cursor to adjust channel width, click to finish
          channelPendingRef.current = finalDraft;
          setChannelStepTwo(true);
          scheduleOverlay();
          return;
        }
        setDrawingsByKey((prev) => ({
          ...prev,
          [drawingKey]: [...(prev[drawingKey] || []), finalDraft],
        }));
        if (!e.shiftKey && finalDraft.type !== 'brush') {
          setActiveTool('none');
        }
      }
      scheduleOverlay();
    },
    [drawingKey, pointToChartCoords, scheduleOverlay]
  );

  const applyView = useCallback(() => {
    const lw = lwRef.current;
    const host = lwcHostRef.current;
    const n = latestRef.current.candles.length;
    if (!lw.chart || !n || lw.t.length !== n || !host || !host.isConnected || host.clientWidth < 80) {
      return;
    }
    const count = clamp(lw.view.count, Math.min(15, n), Math.max(30, Math.min(n + 2, 600)));
    const maxOff = Math.max(0, n - Math.min(10, n));
    let off = clamp(lw.view.off, -count * 0.25, maxOff);
    // Always preserve at least 1.5 candles of open space on the right when near the live candle
    if (off <= 0.1) off = Math.min(off, -1.5);
    lw.view.count = count;
    lw.view.off = off;
    setAwayFromLive(off > 2.5);
    const to = n - 1 - off;
    const from = to - count + 1;
    if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) return;
    lw.isSyncingRange = true;
    lw.suppressUntil = performance.now() + 250;
    syncBaselineTo(to);
    try {
      safeSetLogicalRange(lw.chart, { from, to });
      for (let s = 0; s < lw.panes.length; s++) {
        const p = lw.panes[s];
        const ph = paneHostRefs.current[s];
        const pw = paneWrapRefs.current[s];
        if (p.chart && pw && pw.style.display !== 'none' && ph && ph.clientWidth >= 80) {
          safeSetLogicalRange(p.chart, { from, to });
        }
      }
    } finally {
      lw.isSyncingRange = false;
    }
    scheduleOverlay();
  }, [scheduleOverlay, syncBaselineTo]);

  const fitAllView = useCallback(() => {
    const n = latestRef.current.candles.length;
    if (!n) return;
    const lw = lwRef.current;
    resumeAutoScroll();
    lw.view.off = -2;
    lw.view.count = clamp(n + 2, 15, Math.max(30, Math.min(n + 2, 600)));
    if (lw.chart) lw.chart.priceScale('right').applyOptions({ autoScale: true });
    applyView();
  }, [applyView, resumeAutoScroll]);

  const resetChartView = useCallback(() => {
    const n = latestRef.current.candles.length || 120;
    const lw = lwRef.current;
    resumeAutoScroll();
    lw.view.count = Math.min(120, n);
    lw.view.off = -2;
    if (lw.chart) lw.chart.priceScale('right').applyOptions({ autoScale: true });
    applyView();
  }, [applyView, resumeAutoScroll]);

  const exportChartPng = useCallback(() => {
    const cv = cvRef.current;
    const lw = lwRef.current;
    const c = latestRef.current.candles;
    if (!cv || !c.length || !lw.chart) {
      onToast('Chart is not ready to export.');
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const cssW = cv.clientWidth || cv.width / dpr;
    const chartH = cv.clientHeight || cv.height / dpr;
    const activePaneExports: { chart: any; h: number; slotIdx: number }[] = [];
    for (let s = 0; s < lw.panes.length; s++) {
      const pw = paneWrapRefs.current[s];
      const pc = lw.panes[s]?.chart;
      if (pw && pw.style.display !== 'none' && pc) {
        activePaneExports.push({ chart: pc, h: pw.clientHeight || 135, slotIdx: s });
      }
    }
    const totalPaneH = activePaneExports.reduce((a, b) => a + b.h, 0);
    const headH = 112;
    const footH = 26;
    const out = document.createElement('canvas');
    out.width = Math.round(cssW * dpr);
    out.height = Math.round((headH + chartH + totalPaneH + footH) * dpr);
    const g = out.getContext('2d');
    if (!g) return;
    g.scale(dpr, dpr);
    const C = getCssColors(latestRef.current.theme);
    g.fillStyle = C.bg;
    g.fillRect(0, 0, cssW, headH + chartH + totalPaneH + footH);
    g.fillStyle = C.acc2;
    g.fillRect(0, 0, 5, headH);

    const asset = assetOf(sym);
    const displayName =
      src === 'nse'
        ? YF_NAMES[sym + '.NS']?.[0] || sym
        : src === 'yf'
          ? YF_NAMES[sym]?.[0] || sym
          : asset.n || asset.l || sym;
    const end = c.length - lw.view.off;
    const first = Math.max(0, Math.floor(end - lw.view.count));
    const last = Math.min(c.length - 1, Math.ceil(end) - 1);
    const bars = Math.max(0, last - first + 1);
    const range = bars
      ? `${istStamp(c[first].t, chartTz)}  —  ${istStamp(c[last].t, chartTz)}`
      : 'Range unavailable';
    const source =
      src === 'nse'
        ? 'NSE · MarketAPI2 stock_hist'
        : src === 'yf'
          ? 'Yahoo Finance'
          : 'Binance Auto (Fastest)';
    const taken = new Date();
    const fitText = (txt: string, max: number) => {
      let s = txt;
      while (s.length > 4 && g.measureText(s).width > max) s = s.slice(0, -2) + '…';
      return s;
    };

    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    g.fillStyle = C.mute;
    g.font = '700 10px "Plus Jakarta Sans", system-ui, sans-serif';
    g.fillText('TRACKERDESK  /  CHART SNAPSHOT', 18, 18);
    g.fillStyle = C.tx;
    g.font = '700 20px "Plus Jakarta Sans", system-ui, sans-serif';
    g.fillText(fitText(`${displayName}  (${sym})`, cssW - 36), 18, 42);
    g.fillStyle = C.acc2;
    g.font = '600 12px "Plus Jakarta Sans", system-ui, sans-serif';
    g.fillText(fitText(`${tf} timeframe  ·  ${bars} candles  ·  ${source}`, cssW - 36), 18, 63);
    g.fillStyle = C.mute;
    g.font = '12px "JetBrains Mono", monospace';
    g.fillText(fitText(`Visible range: ${range}`, cssW - 36), 18, 83);
    g.font = '11px "JetBrains Mono", monospace';
    g.fillText(fitText(`Exported: ${istStamp(taken.getTime(), chartTz)}`, cssW - 36), 18, 102);

    g.strokeStyle = C.line;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(16, headH - 1);
    g.lineTo(cssW - 16, headH - 1);
    g.stroke();

    const bgCv = bgCvRef.current;
    if (bgCv && bgCv.width > 0 && bgCv.height > 0) {
      try {
        g.drawImage(bgCv, 0, headH, cssW, chartH);
      } catch {
        // ignore
      }
    }
    try {
      g.drawImage(lw.chart.takeScreenshot(), 0, headH, cssW, chartH);
    } catch {
      // ignore
    }
    g.drawImage(cv, 0, headH, cssW, chartH);
    let curY = headH + chartH;
    for (const pe of activePaneExports) {
      try {
        g.drawImage(pe.chart.takeScreenshot(), 0, curY, cssW, pe.h);
      } catch {
        // ignore
      }
      const pcv = paneCvRefs.current[pe.slotIdx];
      if (pcv) {
        try {
          g.drawImage(pcv, 0, curY, cssW, pe.h);
        } catch {
          // ignore
        }
      }
      curY += pe.h;
    }
    const fy = headH + chartH + totalPaneH;
    g.strokeStyle = C.line;
    g.beginPath();
    g.moveTo(16, fy);
    g.lineTo(cssW - 16, fy);
    g.stroke();
    g.fillStyle = C.mute;
    g.font = '10px "Plus Jakarta Sans", system-ui, sans-serif';
    g.fillText('Educational chart analysis · not financial advice', 18, fy + 17);

    const stamp = taken.toISOString().replace(/[:.]/g, '-');
    const fname = `trackerdesk-${sym}-${tf}-${stamp}.png`;
    out.toBlob((blob) => {
      if (!blob) {
        onToast('PNG export failed.');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fname;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }, 'image/png');
  }, [onToast, src, sym, tf]);

  const toggleChartFullscreen = useCallback(() => {
    const el = cardRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      document.exitFullscreen().catch(() => {
        setNativeFullscreen(false);
      });
      setPseudoFullscreen(false);
      return;
    }
    if (pseudoFullscreenRef.current) {
      setPseudoFullscreen(false);
      return;
    }
    if (typeof el.requestFullscreen === 'function') {
      el.requestFullscreen().catch(() => {
        setPseudoFullscreen(true);
      });
    } else {
      setPseudoFullscreen(true);
    }
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focusIdx(i: number) {
        const n = latestRef.current.candles.length;
        if (!n) return;
        const lw = lwRef.current;
        resumeAutoScroll();
        const maxOff = Math.max(0, n - Math.min(20, lw.view.count));
        lw.view.off = clamp(n - (i + lw.view.count / 2), -lw.view.count * 0.2, maxOff);
        applyView();
      },
      fitAll() {
        fitAllView();
      },
      resetView() {
        resetChartView();
      },
      panByFraction(fraction: number) {
        const n = latestRef.current.candles.length;
        if (!n) return;
        const lw = lwRef.current;
        const step = Math.max(1, Math.round(lw.view.count * Math.abs(fraction)));
        const maxOff = Math.max(0, n - Math.min(20, lw.view.count));
        // negative fraction = pan left into history (+off), positive fraction = pan right (-off)
        lw.view.off = clamp(
          lw.view.off + (fraction < 0 ? step : -step),
          -lw.view.count * 0.2,
          maxOff
        );
        if (fraction > 0) pauseAutoScroll();
        applyView();
      },
      zoomByFactor(factor: number) {
        const n = latestRef.current.candles.length;
        if (!n) return;
        const lw = lwRef.current;
        lw.view.count = clamp(lw.view.count * factor, 15, Math.max(30, Math.min(n, 600)));
        applyView();
      },
      exportPng() {
        exportChartPng();
      },
      toggleFullscreen() {
        toggleChartFullscreen();
      },
    }),
    [applyView, exportChartPng, fitAllView, pauseAutoScroll, resetChartView, resumeAutoScroll, toggleChartFullscreen]
  );

  // Initialize LightweightCharts instance once
  useEffect(() => {
    const host = lwcHostRef.current;
    if (!host) return;
    const lw = lwRef.current;
    if (lw.chart) return;

    const C = getCssColors(latestRef.current.theme);
    const chart = LWC.createChart(host, {
      autoSize: true,
      layout: {
        background: { type: LWC.ColorType.Solid, color: 'rgba(0, 0, 0, 0)' },
        textColor: C.mute,
        fontFamily: '"JetBrains Mono", ui-monospace, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: C.grid },
        horzLines: { color: C.grid, visible: latestRef.current.settings.yAxisGridOn === false },
      },
      crosshair: {
        mode: 0,
        vertLine: { color: C.mute, labelBackgroundColor: C.mute, style: 3, width: 1 },
        horzLine: { color: C.mute, labelBackgroundColor: C.mute, style: 3, width: 1 },
      },
      rightPriceScale: {
        visible: false,
        borderVisible: false,
        minimumWidth: 0,
        mode:
          latestRef.current.settings.yAxisMode === 'log'
            ? LWC.PriceScaleMode.Logarithmic
            : LWC.PriceScaleMode.Normal,
        scaleMargins: { top: 0.04, bottom: 0.11 },
      },
      leftPriceScale: {
        visible: false,
        borderVisible: false,
        minimumWidth: 0,
        scaleMargins: { top: 0.04, bottom: 0.11 },
      },
      timeScale: {
        borderColor: C.line,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 2,
        minBarSpacing: 1.2,
        tickMarkFormatter: ((t: number, type: number) =>
          lwTick(t, type, latestRef.current.settings.chartTz || INDIA_TZ)) as any,
      },
      localization: {
        timeFormatter: (t: number) =>
          fmtT(t * 1000, latestRef.current.settings.chartTz || INDIA_TZ),
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: true,
        axisDoubleClickReset: true,
      },
    });
    lw.chart = chart;

    chart.timeScale().subscribeVisibleLogicalRangeChange((r: { from: number; to: number } | null) => {
      if (!r || lw.isApplyingData || lw.isSyncingRange || performance.now() < lw.suppressUntil) return;
      const n = latestRef.current.candles.length;
      if (!n || host.clientWidth < 80) return;
      const span = r.to - r.from + 1;
      // Guard against transient 0-width / pre-layout collapses
      if (!Number.isFinite(span) || span < 4) return;
      recordRange(r, performance.now() <= lw.userGestureUntil);
      lw.view.count = clamp(span, 4, 5000);
      lw.view.off = clamp(n - 1 - r.to, -lw.view.count * 0.4, Math.max(0, n - 2));
      setAwayFromLive(lw.view.off > 2.5);
      lw.isSyncingRange = true;
      try {
        for (let s = 0; s < lw.panes.length; s++) {
          const p = lw.panes[s];
          const ph = paneHostRefs.current[s];
          const pw = paneWrapRefs.current[s];
          if (p.chart && pw && pw.style.display !== 'none' && ph && ph.clientWidth >= 80) {
            const pr = p.chart.timeScale().getVisibleLogicalRange();
            if (!pr || !rangeEq(pr, r)) {
              safeSetLogicalRange(p.chart, r);
            }
          }
        }
      } finally {
        lw.isSyncingRange = false;
      }
      scheduleOverlay();
    });

    chart.subscribeCrosshairMove((p: any) => {
      if (p && p.point && p.time !== undefined) {
        const i = lw.idx.get(p.time);
        if (i != null) {
          setHover({ i, x: p.point.x, y: p.point.y });
          scheduleOverlay();
          return;
        }
      }
      setHover(null);
      scheduleOverlay();
    });

    const onGestureStart = () => {
      lw.userGestureUntil = performance.now() + 900;
      scheduleOverlay();
    };
    const gestureEvents = ['pointerdown', 'wheel', 'touchstart'];
    gestureEvents.forEach((ev) => host.addEventListener(ev, onGestureStart, { passive: true }));

    const onInteract = () => scheduleOverlay();
    const onPointerMove = (e: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      pointerXRef.current = e.clientX - rect.left;
      pointerYRef.current = e.clientY - rect.top;
      scheduleOverlay();
    };
    const onPointerLeave = () => {
      pointerXRef.current = null;
      pointerYRef.current = null;
      scheduleOverlay();
    };
    const events = ['pointermove', 'pointerup', 'wheel', 'touchmove'];
    events.forEach((ev) => host.addEventListener(ev, onInteract, { passive: true }));
    host.addEventListener('pointermove', onPointerMove, { passive: true });
    host.addEventListener('pointerleave', onPointerLeave, { passive: true });
    const onDbl = () => {
      chart.priceScale('right').applyOptions({ autoScale: true });
      scheduleOverlay();
    };
    host.addEventListener('dblclick', onDbl);

    const scheduleApplyView = () => {
      if (lw.viewRaf) cancelAnimationFrame(lw.viewRaf);
      lw.viewRaf = requestAnimationFrame(() => {
        lw.viewRaf = 0;
        applyView();
      });
    };

    const ro = new ResizeObserver(() => {
      const w = host.clientWidth;
      if (w !== lw.lastW) {
        lw.lastW = w;
        if (w >= 80 && !autoScrollPausedRef.current) scheduleApplyView();
      }
      scheduleOverlay();
    });
    ro.observe(host);

    return () => {
      gestureEvents.forEach((ev) => host.removeEventListener(ev, onGestureStart));
      events.forEach((ev) => host.removeEventListener(ev, onInteract));
      host.removeEventListener('pointermove', onPointerMove);
      host.removeEventListener('pointerleave', onPointerLeave);
      host.removeEventListener('dblclick', onDbl);
      ro.disconnect();
      if (lw.raf) {
        cancelAnimationFrame(lw.raf);
        lw.raf = 0;
      }
      if (lw.viewRaf) {
        cancelAnimationFrame(lw.viewRaf);
        lw.viewRaf = 0;
      }
      for (const p of lw.panes) {
        if (p.ro) {
          p.ro.disconnect();
          p.ro = null;
        }
        if (p.chart) {
          p.chart.remove();
          p.chart = null;
          p.pl = [];
          p.ph = null;
          p.plevels = [];
        }
      }
      chart.remove();
      lw.chart = null;
      lw.main = null;
      lw.volSeries = null;
      lw.mainType = null;
      lw.lines = {};
      lw.lineOn = {};
    };
  }, [applyView, scheduleOverlay, recordRange, autoScrollPausedRef]);

  // Update theme colors, chart timezone, and Y-axis mode/grid when settings change
  useEffect(() => {
    const lw = lwRef.current;
    if (!lw.chart) return;
    const C = getCssColors(theme);
    const horzGridVisible = settings.yAxisGridOn === false;
    const priceMode =
      settings.yAxisMode === 'log' ? LWC.PriceScaleMode.Logarithmic : LWC.PriceScaleMode.Normal;
    const opts = (isPane: boolean) => ({
      layout: {
        background: { type: LWC.ColorType.Solid, color: isPane ? C.bg : 'rgba(0, 0, 0, 0)' },
        textColor: C.mute,
      },
      grid: {
        vertLines: { color: C.grid },
        horzLines: { color: C.grid, visible: isPane ? true : horzGridVisible },
      },
      crosshair: {
        vertLine: { color: C.mute, labelBackgroundColor: C.mute },
        horzLine: { color: C.mute, labelBackgroundColor: C.mute },
      },
      rightPriceScale: {
        visible: false,
        borderColor: C.line,
        ...(isPane ? {} : { mode: priceMode }),
      },
      leftPriceScale: { visible: false, borderColor: C.line },
      timeScale: {
        borderColor: C.line,
        tickMarkFormatter: ((t: number, type: number) => lwTick(t, type, chartTz)) as any,
      },
      localization: {
        timeFormatter: (t: number) => fmtT(t * 1000, chartTz),
        ...(isPane ? { priceFormatter: paneFmt } : {}),
      },
    });
    lw.chart.applyOptions(opts(false));
    for (const p of lw.panes) {
      if (p.chart) p.chart.applyOptions(opts(true));
    }
    scheduleOverlay();
  }, [theme, chartTz, settings.yAxisGridOn, settings.yAxisMode, scheduleOverlay]);

  const matchesChartSym = useCallback(
    (itemSym: string, itemSrc?: string) => {
      const a = String(itemSym || '').trim().toUpperCase();
      const b = sym.trim().toUpperCase();
      if (!a || !b) return false;
      if (a === b) return true;
      const aBase = a.replace(/\.(NS|BO)$/i, '');
      const bBase = b.replace(/\.(NS|BO)$/i, '');
      return (
        aBase === bBase &&
        (src === 'nse' || itemSrc === 'nse' || /\.(NS|BO)$/i.test(a) || /\.(NS|BO)$/i.test(b))
      );
    },
    [sym, src]
  );

  // Fetch Relative % Benchmark Comparison symbol data
  useEffect(() => {
    if (!compareConfig) {
      setCompareCandles([]);
      setCompareLoading(false);
      setCompareError('');
      return;
    }
    if (compareConfig.sym.toUpperCase() === sym.toUpperCase() && compareConfig.src === src) {
      setCompareCandles([]);
      setCompareLoading(false);
      setCompareError('Same as primary');
      return;
    }
    let alive = true;
    setCompareLoading(true);
    setCompareError('');

    const mapCompareTf = (t: string): string => {
      if (YF_TF[t]) return t;
      if (t === '1s') return '5m';
      if (t === '4h') return '1h';
      if (t === '3d') return '1d';
      if (t === '1w' || t === '1M') return '1wk';
      return '1d';
    };

    const run = async () => {
      try {
        const useMarket = compareConfig.src === 'bn' ? 'auto' : 'yf';
        const fetchSym =
          compareConfig.src === 'nse' && !compareConfig.sym.endsWith('.NS')
            ? `${compareConfig.sym.replace(/\.NS$/i, '').toUpperCase()}.NS`
            : compareConfig.sym;
        const fetchTf =
          useMarket === 'yf'
            ? mapCompareTf(tf)
            : tf === '1s'
              ? '1m'
              : tf === '1wk'
                ? '1w'
                : tf;
        const rows = await loadKlines(fetchSym, fetchTf, 500, useMarket);
        if (!alive) return;
        setCompareCandles(rows);
        setCompareLoading(false);
      } catch (err) {
        if (!alive) return;
        setCompareCandles([]);
        setCompareLoading(false);
        setCompareError(err instanceof Error ? err.message : 'Compare load failed');
      }
    };
    run();
    return () => {
      alive = false;
    };
  }, [compareConfig, tf, sym, src]);

  const compareSeriesData = useMemo(() => {
    if (!compareConfig || !compareCandles.length || candles.length < 2) return null;
    const n = candles.length;
    const aligned: (number | null)[] = new Array(n).fill(null);
    const rawMatches: (number | null)[] = new Array(n).fill(null);
    const firstCompT = compareCandles[0].t;
    let j = 0;
    let firstOverlapIdx = -1;
    for (let i = 0; i < n; i++) {
      const t = candles[i].t;
      if (t < firstCompT) continue;
      while (j + 1 < compareCandles.length && compareCandles[j + 1].t <= t) {
        j++;
      }
      const cVal = compareCandles[j].c;
      if (Number.isFinite(cVal) && cVal > 0) {
        rawMatches[i] = cVal;
        if (firstOverlapIdx === -1) firstOverlapIdx = i;
      }
    }
    if (firstOverlapIdx === -1 || firstOverlapIdx >= n - 1) return null;
    const preferredAnchor = Math.max(firstOverlapIdx, n - 120);
    let anchorIdx = preferredAnchor;
    while (anchorIdx < n - 1 && (rawMatches[anchorIdx] == null || !(candles[anchorIdx].c > 0))) {
      anchorIdx++;
    }
    const basePrim = candles[anchorIdx]?.c;
    const baseComp = rawMatches[anchorIdx];
    if (!Number.isFinite(basePrim) || basePrim <= 0 || baseComp == null || baseComp <= 0) {
      return null;
    }
    for (let i = anchorIdx; i < n; i++) {
      const cv = rawMatches[i];
      if (cv != null) aligned[i] = basePrim * (cv / baseComp);
    }
    const endPrim = candles[n - 1].c;
    const endComp = rawMatches[n - 1];
    const primPct = basePrim > 0 ? ((endPrim - basePrim) / basePrim) * 100 : null;
    const compPct = endComp != null && baseComp > 0 ? ((endComp - baseComp) / baseComp) * 100 : null;
    const spreadPct = primPct != null && compPct != null ? primPct - compPct : null;
    return { aligned, primPct, compPct, spreadPct };
  }, [compareConfig, compareCandles, candles]);

  const compareSyncKey = compareSeriesData
    ? `${compareConfig?.sym || ''}|${compareSeriesData.aligned.length}|${compareSeriesData.compPct?.toFixed(3) ?? ''}`
    : '';

  // Sync main chart data, overlays, markers, and lower study pane
  useEffect(() => {
    const lw = lwRef.current;
    if (!lw.chart) return;
    const C = getCssColors(theme);
    const type = settings.ctype === 'ha' ? 'candle' : settings.ctype;

    lw.isApplyingData = true;
    try {
      if (!lw.main || lw.mainType !== type) {
        for (const k of Object.keys(lw.lines)) lw.chart.removeSeries(lw.lines[k]);
        lw.lines = {};
        lw.lineOn = {};
        tradePriceLinesRef.current = [];
        if (lw.main) lw.chart.removeSeries(lw.main);
        const o = { priceLineVisible: true, lastValueVisible: true };
        lw.main =
          type === 'line'
            ? lw.chart.addLineSeries({ ...o, lineWidth: 2 })
            : type === 'area'
              ? lw.chart.addAreaSeries({ ...o, lineWidth: 2 })
              : type === 'ohlc'
                ? lw.chart.addBarSeries({ ...o, thinBars: false })
                : lw.chart.addCandlestickSeries({ ...o, borderVisible: false });
        lw.mainType = type;
        lw.prec = null;
        lw.slotBucket = null;
      }

      const setLine = (
        name: string,
        arr: (number | null)[] | null,
        color?: string,
        w?: number,
        ls?: number
      ) => {
        let s = lw.lines[name];
        if (!arr) {
          if (s && lw.lineOn[name]) {
            s.setData([]);
            lw.lineOn[name] = false;
          }
          return;
        }
        if (!s) {
          s = lw.chart.addLineSeries({
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });
          lw.lines[name] = s;
        }
        s.applyOptions({ color, lineWidth: w || 1, lineStyle: ls || 0 });
        const T = lw.t;
        const d = new Array(arr.length);
        for (let i = 0; i < arr.length; i++) {
          const v = arr[i];
          d[i] = v != null && Number.isFinite(v) ? { time: T[i], value: v } : { time: T[i] };
        }
        s.setData(d);
        lw.lineOn[name] = true;
      };

      const showVolUnderlay = settings.volumeUnderlayOn !== false;
      lw.chart.priceScale('right').applyOptions({
        scaleMargins: { top: 0.04, bottom: showVolUnderlay ? 0.11 : 0.04 },
      });
      if (!lw.volSeries) {
        lw.volSeries = lw.chart.addHistogramSeries({
          priceFormat: { type: 'volume' },
          priceScaleId: 'vol-underlay',
          priceLineVisible: false,
          lastValueVisible: false,
        });
        lw.chart.priceScale('vol-underlay').applyOptions({
          scaleMargins: { top: 0.9, bottom: 0 },
          borderVisible: false,
          visible: false,
        });
      }

      const n = candles.length;
      if (!n || !res) {
        lw.lastSync = null;
        lw.prevKey = '';
        lw.prec = null;
        lw.main.setData([]);
        lw.main.setMarkers([]);
        lw.volSeries.setData([]);
        for (const k of Object.keys(lw.lines)) setLine(k, null);
        lw.t = [];
        lw.idx = new Map();
        setPaneLabels(['', '', '']);
        for (let s = 0; s < lw.panes.length; s++) {
          const pw = paneWrapRefs.current[s];
          if (pw) pw.style.display = 'none';
        }
        scheduleOverlay();
        return;
      }

      // Reset view & resume auto-scroll cleanly whenever sym/src/tf/dataSource changes with loaded data
      const symTfKey = `${sym}|${src}|${tf}|${dataSource}`;
      const symChanged = lw.prevKey !== symTfKey;

      // Fast incremental path: when only the current forming bar ticked intra-bar,
      // call lw.main.update() in <0.3ms instead of replacing all 500 bars with setData().
      const needsResSeries =
        settings.ema || (!settings.cleanChart && (settings.swOn || settings.chartPatternsOn));
      const needsBbSeries = settings.bbOn;
      const needsPriceIndSeries =
        settings.ema9_200 ||
        settings.showEmaRibbon ||
        settings.showSMA ||
        settings.showHMA ||
        settings.showKama ||
        settings.showVWMA ||
        settings.showVWAP ||
        settings.showAvwap ||
        settings.showVwapBands ||
        settings.showIchi ||
        settings.showST ||
        settings.showChandelier ||
        settings.showLinReg ||
        settings.showKC ||
        settings.showDC;
      const needsPanesSeries =
        (settings.panes && settings.panes.length > 0) ||
        (settings.pane && settings.pane !== 'none');

      const prevSync = lw.lastSync;
      if (
        !symChanged &&
        prevSync &&
        lw.main &&
        lw.mainType === type &&
        prevSync.symTfKey === symTfKey &&
        prevSync.type === type &&
        prevSync.count === n &&
        n >= 2 &&
        lw.t.length === n &&
        candles[0].t === prevSync.firstT &&
        candles[0].o === prevSync.firstO &&
        candles[0].h === prevSync.firstH &&
        candles[0].l === prevSync.firstL &&
        candles[0].c === prevSync.firstC &&
        candles[n - 1].t === prevSync.lastT &&
        candles[n - 1].closed === prevSync.lastClosed &&
        prevSync.theme === theme &&
        prevSync.settingsRef === settings &&
        prevSync.compareKey === compareSyncKey &&
        (!needsResSeries || prevSync.resRef === res) &&
        (!needsBbSeries || prevSync.bbRef === bb) &&
        (!needsPanesSeries || prevSync.indRef === ind) &&
        (!needsPriceIndSeries || prevSync.priceIndRef === priceInd)
      ) {
        const lastIdx = n - 1;
        const lastRaw = candles[lastIdx];
        const lastT = lw.t[lastIdx];
        if (type === 'line' || type === 'area') {
          if (Number.isFinite(lastRaw.c) && lastRaw.c > 0) {
            lw.main.update({ time: lastT, value: lastRaw.c });
          }
        } else {
          let k = lastRaw;
          if (settings.ctype === 'ha' && haCandles.length >= 2) {
            const prevHa = haCandles[lastIdx - 1];
            const hc = (lastRaw.o + lastRaw.h + lastRaw.l + lastRaw.c) / 4;
            const ho = (prevHa.o + prevHa.c) / 2;
            k = {
              ...lastRaw,
              o: ho,
              h: Math.max(lastRaw.h, ho, hc),
              l: Math.min(lastRaw.l, ho, hc),
              c: hc,
            };
          }
          if (Number.isFinite(k.c) && k.c > 0 && Number.isFinite(k.o) && k.o > 0) {
            const barItem: any = {
              time: lastT,
              open: k.o,
              high: Number.isFinite(k.h) && k.h > 0 ? k.h : Math.max(k.o, k.c),
              low: Number.isFinite(k.l) && k.l > 0 ? k.l : Math.min(k.o, k.c),
              close: k.c,
            };
            if (!lastRaw.closed && type === 'candle') {
              const col = barItem.close >= barItem.open ? C.up : C.down;
              barItem.color = rgba(col, 0.55);
              barItem.wickColor = col;
              barItem.borderColor = col;
            }
            lw.main.update(barItem);
          }
        }
        if (lw.volSeries) {
          if (showVolUnderlay) {
            lw.volSeries.update({
              time: lastT,
              value: Number.isFinite(lastRaw.v) && lastRaw.v >= 0 ? lastRaw.v : 0,
              color: rgba(lastRaw.c >= lastRaw.o ? C.up : C.down, 0.35),
            });
          } else {
            lw.volSeries.setData([]);
          }
        }
        scheduleOverlay();
        return;
      }

      const savedRangeBeforePush =
        !symChanged && autoScrollPausedRef.current
          ? lw.chart.timeScale().getVisibleLogicalRange()
          : null;
      if (symChanged) {
        lw.prevKey = symTfKey;
        lw.prec = null;
        resumeAutoScroll();
        syncBaselineTo(null);
        lw.view = { count: Math.min(120, n), off: -2 };
        lw.chart.priceScale('right').applyOptions({ autoScale: true });
      }

      const T = new Array<number>(n);
      let pv = -Infinity;
      for (let i = 0; i < n; i++) {
        let t = Number.isFinite(candles[i].t) ? Math.floor(candles[i].t / 1000) : pv + 1;
        if (!Number.isFinite(t) || t <= pv) t = pv === -Infinity ? 0 : pv + 1;
        T[i] = t;
        pv = t;
      }
      lw.t = T;
      lw.idx = new Map();
      T.forEach((t, i) => lw.idx.set(t, i));

      const K =
        settings.ctype === 'ha'
          ? haCandles.length === n
            ? haCandles
            : heikin(candles)
          : candles;
      if (type === 'candle') {
        lw.main.applyOptions({
          upColor: C.up,
          downColor: C.down,
          wickUpColor: C.up,
          wickDownColor: C.down,
          borderVisible: false,
        });
      } else if (type === 'ohlc') {
        lw.main.applyOptions({ upColor: C.up, downColor: C.down });
      } else if (type === 'line') {
        lw.main.applyOptions({ color: C.e2 });
      } else {
        lw.main.applyOptions({
          lineColor: C.e2,
          topColor: rgba(C.e2, 0.28),
          bottomColor: rgba(C.e2, 0.02),
        });
      }

      let data: any[];
      if (type === 'line' || type === 'area') {
        const lineData: any[] = [];
        for (let i = 0; i < n; i++) {
          const val = candles[i].c;
          if (Number.isFinite(val) && val > 0) {
            lineData.push({ time: T[i], value: val });
          }
        }
        data = lineData;
      } else {
        const barData: any[] = [];
        for (let i = 0; i < n; i++) {
          const k = K[i];
          if (Number.isFinite(k.c) && k.c > 0 && Number.isFinite(k.o) && k.o > 0) {
            barData.push({
              time: T[i],
              open: k.o,
              high: Number.isFinite(k.h) && k.h > 0 ? k.h : Math.max(k.o, k.c),
              low: Number.isFinite(k.l) && k.l > 0 ? k.l : Math.min(k.o, k.c),
              close: k.c,
            });
          }
        }
        data = barData;
        const L = data.length - 1;
        if (L >= 0 && !candles[n - 1].closed && type === 'candle') {
          const col = data[L].close >= data[L].open ? C.up : C.down;
          Object.assign(data[L], { color: rgba(col, 0.55), wickColor: col, borderColor: col });
        }
      }
      lw.main.setData(data);
      if (lw.volSeries) {
        if (showVolUnderlay) {
          lw.volSeries.setData(
            candles.map((b, i) => ({
              time: T[i],
              value: Number.isFinite(b.v) && b.v >= 0 ? b.v : 0,
              color: rgba(b.c >= b.o ? C.up : C.down, 0.35),
            }))
          );
        } else {
          lw.volSeries.setData([]);
        }
      }

      const px = candles[n - 1].c;
      const prec = px >= 1000 ? 2 : px >= 1 ? 4 : px >= 0.01 ? 6 : 8;
      const safeSpan =
        settings.yAxisMode !== 'log' ? resolveSafeAxisSpan(settings.yAxisSpan, px) : 0;
      const yScaleChanged =
        prevSync?.settingsRef?.yAxisSpan !== settings.yAxisSpan ||
        prevSync?.settingsRef?.yAxisMode !== settings.yAxisMode;
      lw.main.applyOptions({
        ...(lw.prec !== prec
          ? { priceFormat: { type: 'price', precision: prec, minMove: Math.pow(10, -prec) } }
          : {}),
        autoscaleInfoProvider:
          safeSpan > 0
            ? (original: () => any) => {
                const info = typeof original === 'function' ? original() : null;
                if (!info || !info.priceRange) return info;
                const { minValue, maxValue } = info.priceRange;
                const curSpan = maxValue - minValue;
                if (!Number.isFinite(curSpan) || curSpan >= safeSpan) return info;
                const mid = (minValue + maxValue) / 2;
                return {
                  ...info,
                  priceRange: {
                    minValue: mid - safeSpan / 2,
                    maxValue: mid + safeSpan / 2,
                  },
                };
              }
            : undefined,
      });
      lw.prec = prec;
      if (symChanged || safeSpan > 0 || yScaleChanged) {
        lw.chart.priceScale('right').applyOptions({ autoScale: true });
      }

      if (settings.ema) {
        setLine('ema20', res.e20, C.e1, 2);
        setLine('ema50', res.e50, C.e2, 2);
      } else {
        setLine('ema20', null);
        setLine('ema50', null);
      }
      if (priceInd && settings.ema9_200) {
        setLine('ema9', priceInd.ema9, C.up, 1);
        setLine('ema200', priceInd.ema200, C.down, 2);
      } else {
        setLine('ema9', null);
        setLine('ema200', null);
      }
      if (settings.bbOn && bb) {
        setLine('bbU', bb.up, C.bb, 1, 2);
        setLine('bbM', bb.mid, C.bb, 1);
        setLine('bbL', bb.lo, C.bb, 1, 2);
      } else {
        setLine('bbU', null);
        setLine('bbM', null);
        setLine('bbL', null);
      }
      if (priceInd && settings.showSMA) {
        setLine('sma20', priceInd.sma20, C.acc, 1);
        setLine('sma50', priceInd.sma50, C.e2, 1);
        setLine('sma200', priceInd.sma200, C.bb, 2);
      } else {
        setLine('sma20', null);
        setLine('sma50', null);
        setLine('sma200', null);
      }
      if (priceInd && settings.showHMA) {
        setLine('hma20', priceInd.hma20, '#a855f7', 2);
      } else {
        setLine('hma20', null);
      }
      if (priceInd && settings.showVWMA) {
        setLine('vwma20', priceInd.vwma20, '#06b6d4', 2);
      } else {
        setLine('vwma20', null);
      }
      const nvw =
        src === 'nse' && candles.some((x) => Number.isFinite(x.vw))
          ? candles.map((x) => (Number.isFinite(x.vw) ? (x.vw as number) : null))
          : null;
      if (settings.showVWAP && (nvw || priceInd)) {
        setLine('vwap', nvw || priceInd!.vwap, C.acc2, 2, 1);
      } else {
        setLine('vwap', null);
      }
      if (priceInd && settings.showAvwap) {
        setLine('avwap', priceInd.avwapSwing, '#0ea5e9', 2, 1);
      } else {
        setLine('avwap', null);
      }
      if (priceInd && settings.showVwapBands) {
        setLine('vwapU', priceInd.vwapUp, C.acc2, 1, 2);
        setLine('vwapL', priceInd.vwapLo, C.acc2, 1, 2);
      } else {
        setLine('vwapU', null);
        setLine('vwapL', null);
      }
      if (priceInd && settings.showIchi) {
        setLine('tenkan', priceInd.tenkan, C.up, 1);
        setLine('kijun', priceInd.kijun, C.down, 1);
        setLine('spanA', priceInd.spanA, C.e2, 1, 2);
        setLine('spanB', priceInd.spanB, C.bb, 1, 2);
      } else {
        ['tenkan', 'kijun', 'spanA', 'spanB'].forEach((k) => setLine(k, null));
      }
      if (priceInd && settings.showST) {
        setLine(
          'stUp',
          priceInd.super.map((v, i) => (priceInd.superDir[i] === 1 ? v : null)),
          C.up,
          2
        );
        setLine(
          'stDn',
          priceInd.super.map((v, i) => (priceInd.superDir[i] === -1 ? v : null)),
          C.down,
          2
        );
      } else {
        setLine('stUp', null);
        setLine('stDn', null);
      }
      if (priceInd && settings.showKC) {
        setLine('kcU', priceInd.kcUp, C.bb, 1, 2);
        setLine('kcM', priceInd.kcMid, C.bb, 1);
        setLine('kcL', priceInd.kcLo, C.bb, 1, 2);
      } else {
        ['kcU', 'kcM', 'kcL'].forEach((k) => setLine(k, null));
      }
      if (priceInd && settings.showDC) {
        setLine('dcH', priceInd.dcHi, C.up, 1, 2);
        setLine('dcL', priceInd.dcLo, C.down, 1, 2);
      } else {
        setLine('dcH', null);
        setLine('dcL', null);
      }
      if (priceInd && settings.showEmaRibbon) {
        setLine('ema21', priceInd.ema21, '#06b6d4', 1);
        setLine('ema55', priceInd.ema55, '#3b82f6', 1);
        setLine('ema100', priceInd.ema100, '#a855f7', 1);
        setLine('ema200R', priceInd.ema200, '#f43f5e', 2);
      } else {
        ['ema21', 'ema55', 'ema100', 'ema200R'].forEach((k) => setLine(k, null));
      }
      if (priceInd && settings.showKama) {
        setLine('kama20', priceInd.kama20, '#f97316', 2);
      } else {
        setLine('kama20', null);
      }
      if (priceInd && settings.showChandelier) {
        setLine(
          'chLong',
          priceInd.chandelier.map((v, i) => (priceInd.chandelierDir[i] === 1 ? v : null)),
          '#10b981',
          2
        );
        setLine(
          'chShort',
          priceInd.chandelier.map((v, i) => (priceInd.chandelierDir[i] === -1 ? v : null)),
          '#ef4444',
          2
        );
      } else {
        setLine('chLong', null);
        setLine('chShort', null);
      }
      if (priceInd && settings.showLinReg) {
        setLine('lrMid', priceInd.linregMid, '#38bdf8', 1, 2);
        setLine('lrUp', priceInd.linregUp, '#f59e0b', 1, 3);
        setLine('lrLo', priceInd.linregLo, '#f59e0b', 1, 3);
      } else {
        ['lrMid', 'lrUp', 'lrLo'].forEach((k) => setLine(k, null));
      }
      setLine('compare', compareSeriesData?.aligned ?? null, '#a855f7', 2, 0);

      updateMarkers();

      // Multi-pane lower study indicators (up to MAX_STUDY_PANES simultaneous panes)
      const requestedPanes: PaneId[] = (
        settings.panes && settings.panes.length
          ? settings.panes
          : settings.pane && settings.pane !== 'none'
            ? [settings.pane]
            : []
      )
        .filter((id) => id !== 'none')
        .slice(0, MAX_STUDY_PANES);

      const nextLabels: [string, string, string] = ['', '', ''];

      for (let slotIdx = 0; slotIdx < MAX_STUDY_PANES; slotIdx++) {
        const paneId = requestedPanes[slotIdx];
        const sp =
          !paneId || !ind || !candles.length
            ? null
            : paneSpec(paneId, candles, ind, {
                up: C.up,
                dn: C.down,
                a2: C.acc2,
                a1: C.acc,
              });
        const pWrap = paneWrapRefs.current[slotIdx];
        const pHost = paneHostRefs.current[slotIdx];
        const pState = lw.panes[slotIdx];
        if (pWrap) pWrap.style.display = sp ? 'block' : 'none';

        if (sp && pHost) {
          if (!pState.chart) {
            const pc = LWC.createChart(pHost, {
              autoSize: true,
              layout: {
                background: { type: LWC.ColorType.Solid, color: C.bg },
                textColor: C.mute,
                fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                fontSize: 11,
              },
              grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
              crosshair: {
                mode: 0,
                vertLine: { color: C.mute, labelBackgroundColor: C.mute, style: 3, width: 1 },
                horzLine: { color: C.mute, labelBackgroundColor: C.mute, style: 3, width: 1 },
              },
              rightPriceScale: {
                visible: false,
                borderVisible: false,
                minimumWidth: 0,
                scaleMargins: { top: 0.12, bottom: 0.08 },
              },
              leftPriceScale: {
                visible: false,
                borderVisible: false,
                minimumWidth: 0,
                scaleMargins: { top: 0.12, bottom: 0.08 },
              },
              timeScale: {
                borderColor: C.line,
                timeVisible: true,
                secondsVisible: false,
                rightOffset: 3,
                minBarSpacing: 1.2,
                tickMarkFormatter: ((t: number, type: number) =>
                  lwTick(t, type, latestRef.current.settings.chartTz || INDIA_TZ)) as any,
              },
              localization: {
                timeFormatter: (t: number) =>
                  fmtT(t * 1000, latestRef.current.settings.chartTz || INDIA_TZ),
                priceFormatter: paneFmt,
              },
              handleScroll: {
                mouseWheel: true,
                pressedMouseMove: true,
                horzTouchDrag: true,
                vertTouchDrag: false,
              },
              handleScale: {
                mouseWheel: true,
                pinch: true,
                axisPressedMouseMove: true,
                axisDoubleClickReset: true,
              },
            });
            pState.chart = pc;
            pState.ph = pc.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false, base: 0 });
            pState.pl = [];
            for (let k = 0; k < 3; k++) {
              pState.pl.push(
                pc.addLineSeries({
                  priceLineVisible: false,
                  lastValueVisible: false,
                  crosshairMarkerVisible: false,
                  lineWidth: 2,
                })
              );
            }
            const markPaneInteract = () => {
              const now = performance.now();
              pState.interactUntil = now + 800;
              lw.userGestureUntil = now + 900;
            };
            ['pointerdown', 'wheel', 'touchstart'].forEach((ev) =>
              pHost.addEventListener(ev, markPaneInteract, { passive: true })
            );
            pc.timeScale().subscribeVisibleLogicalRangeChange((r: any) => {
              if (
                !r ||
                lw.isApplyingData ||
                lw.isSyncingRange ||
                performance.now() < lw.suppressUntil ||
                performance.now() > pState.interactUntil
              ) {
                return;
              }
              if (!lw.chart || !lwcHostRef.current || lwcHostRef.current.clientWidth < 80) return;
              if (pHost.clientWidth < 80) return;
              const span = r.to - r.from + 1;
              if (!Number.isFinite(span) || span < 4) return;
              recordRange(r, true);
              lw.isSyncingRange = true;
              try {
                const mr = lw.chart.timeScale().getVisibleLogicalRange();
                if (!mr || !rangeEq(mr, r)) {
                  safeSetLogicalRange(lw.chart, r);
                  const curN = latestRef.current.candles.length;
                  if (curN) {
                    lw.view.count = clamp(span, 4, 5000);
                    lw.view.off = clamp(curN - 1 - r.to, -lw.view.count * 0.4, Math.max(0, curN - 2));
                  }
                }
                for (let j = 0; j < lw.panes.length; j++) {
                  if (j === slotIdx) continue;
                  const other = lw.panes[j];
                  const ow = paneWrapRefs.current[j];
                  const oh = paneHostRefs.current[j];
                  if (other.chart && ow && ow.style.display !== 'none' && oh && oh.clientWidth >= 80) {
                    safeSetLogicalRange(other.chart, r);
                  }
                }
              } finally {
                lw.isSyncingRange = false;
              }
              scheduleOverlay();
            });
            const pRo = new ResizeObserver(() => {
              const pw = pHost.clientWidth;
              if (pw !== pState.lastW) {
                pState.lastW = pw;
                if (pw >= 80 && lw.chart && !lw.isSyncingRange && !autoScrollPausedRef.current) {
                  if (lw.viewRaf) cancelAnimationFrame(lw.viewRaf);
                  lw.viewRaf = requestAnimationFrame(() => {
                    lw.viewRaf = 0;
                    applyView();
                  });
                }
              }
              scheduleOverlay();
            });
            pRo.observe(pHost);
            pState.ro = pRo;
          }

          const prov = sp.fixed
            ? () => ({ priceRange: { minValue: sp.fixed![0], maxValue: sp.fixed![1] } })
            : sp.zeroMin
              ? (original: () => any) => {
                  const info = typeof original === 'function' ? original() : original;
                  if (info && info.priceRange) {
                    return {
                      ...info,
                      priceRange: {
                        ...info.priceRange,
                        minValue: Math.min(0, info.priceRange.minValue),
                      },
                    };
                  }
                  return info ?? null;
                }
              : (original: () => any) => (typeof original === 'function' ? original() : null);

          if (sp.bars && sp.barCol) {
            pState.ph.setData(
              sp.bars.map((v, i) => ({
                time: T[i],
                value: Number.isFinite(v) ? v : 0,
                color: rgba(sp.barCol!(i), 0.8),
              }))
            );
          } else {
            pState.ph.setData([]);
          }
          pState.ph.applyOptions({ autoscaleInfoProvider: prov });

          let anchor = sp.bars ? pState.ph : null;
          for (let k = 0; k < 3; k++) {
            const ln = sp.lines[k];
            if (ln) {
              pState.pl[k].setData(
                T.map((t, i) => (Number.isFinite(ln.a[i]) ? { time: t, value: ln.a[i] } : { time: t }))
              );
              pState.pl[k].applyOptions({ color: ln.col, autoscaleInfoProvider: prov });
              if (!anchor || anchor === pState.ph) anchor = pState.pl[k];
            } else {
              pState.pl[k].setData([]);
            }
          }
          pState.plevels.forEach((x) => {
            try {
              x.s.removePriceLine(x.l);
            } catch {
              // ignore
            }
          });
          pState.plevels = [];
          pState.anchor = anchor;
          pState.levelVals = sp.levels || [];
          let latestPaneVal: number | null = null;
          let paneUp = true;
          const primaryLine = sp.lines[0]?.a;
          if (primaryLine && primaryLine.length) {
            for (let k = primaryLine.length - 1; k >= 0; k--) {
              if (Number.isFinite(primaryLine[k])) {
                latestPaneVal = primaryLine[k];
                const prev = k > 0 && Number.isFinite(primaryLine[k - 1]) ? primaryLine[k - 1] : latestPaneVal;
                paneUp = latestPaneVal >= prev;
                break;
              }
            }
          } else if (sp.bars && sp.bars.length) {
            for (let k = sp.bars.length - 1; k >= 0; k--) {
              if (Number.isFinite(sp.bars[k])) {
                latestPaneVal = sp.bars[k];
                paneUp = latestPaneVal >= 0;
                break;
              }
            }
          }
          pState.lastVal = latestPaneVal;
          pState.isUp = paneUp;

          if (anchor) {
            for (const lv of sp.levels) {
              pState.plevels.push({
                s: anchor,
                l: anchor.createPriceLine({
                  price: lv,
                  color: rgba(C.mute, 0.55),
                  lineWidth: 1,
                  lineStyle: 2,
                  axisLabelVisible: false,
                  title: '',
                }),
              });
            }
          }
          nextLabels[slotIdx] = sp.label;
        }
      }
      setPaneLabels(nextLabels);

      // Restore/apply intended view AFTER both charts and panes have their updated series data,
      // unless auto-scroll is temporarily paused by a manual right-scroll.
      if (!symChanged && autoScrollPausedRef.current && savedRangeBeforePush) {
        lw.isSyncingRange = true;
        lw.suppressUntil = performance.now() + 250;
        syncBaselineTo(savedRangeBeforePush.to);
        try {
          safeSetLogicalRange(lw.chart, savedRangeBeforePush);
          for (let s = 0; s < lw.panes.length; s++) {
            const p = lw.panes[s];
            const ph = paneHostRefs.current[s];
            const pw = paneWrapRefs.current[s];
            if (p.chart && pw && pw.style.display !== 'none' && ph && ph.clientWidth >= 80) {
              safeSetLogicalRange(p.chart, savedRangeBeforePush);
            }
          }
        } finally {
          lw.isSyncingRange = false;
        }
      } else {
        applyView();
        if (symChanged) {
          lw.chart.priceScale('right').applyOptions({ autoScale: true });
          if (lw.viewRaf) cancelAnimationFrame(lw.viewRaf);
          lw.viewRaf = requestAnimationFrame(() => {
            lw.viewRaf = 0;
            lw.chart?.priceScale('right').applyOptions({ autoScale: true });
            applyView();
            scheduleOverlay();
          });
        }
      }
      lw.lastSync = {
        symTfKey,
        type,
        count: n,
        firstT: candles[0].t,
        firstO: candles[0].o,
        firstH: candles[0].h,
        firstL: candles[0].l,
        firstC: candles[0].c,
        lastT: candles[n - 1].t,
        lastClosed: candles[n - 1].closed,
        theme,
        settingsRef: settings,
        selectedBarIdx,
        resRef: res,
        bbRef: bb,
        indRef: ind,
        priceIndRef: priceInd,
        smcRef: smc,
        extraStatsRef: extraStats,
        majorLevelsRef: majorLevels,
        groupedBookRef: groupedBook,
        sessionsRef: sessions,
        compareKey: compareSyncKey,
      };
      scheduleOverlay();
    } finally {
      lw.isApplyingData = false;
    }
  }, [
    sym,
    src,
    tf,
    dataSource,
    candles,
    haCandles,
    bb,
    res,
    ind,
    priceInd,
    smc,
    extraStats,
    majorLevels,
    selectedMajorLevelId,
    groupedBook,
    sessions,
    settings,
    selectedBarIdx,
    theme,
    compareSeriesData,
    compareSyncKey,
    updateMarkers,
    applyView,
    scheduleOverlay,
    autoScrollPausedRef,
    resumeAutoScroll,
    syncBaselineTo,
  ]);

  // Plot active Simulator Positions, Pending Orders, Price Alerts & Portfolio Holdings onto main chart
  // (placed AFTER main series creation/sync effect so switching chart types preserves price lines)
  useEffect(() => {
    const lw = lwRef.current;
    const clearLines = () => {
      if (lw.main && tradePriceLinesRef.current.length) {
        for (const pl of tradePriceLinesRef.current) {
          try {
            lw.main.removePriceLine(pl);
          } catch {
            // series may already have been replaced
          }
        }
      }
      tradePriceLinesRef.current = [];
    };

    clearLines();
    if (!showTradeLines || !lw.main || !candles.length) return clearLines;

    const addPL = (
      price: number | null | undefined,
      color: string,
      title: string,
      lineWidth = 1,
      lineStyle = 2
    ) => {
      if (price == null || !Number.isFinite(price) || price <= 0 || !lw.main) return;
      try {
        const pl = lw.main.createPriceLine({
          price,
          color,
          lineWidth,
          lineStyle,
          axisLabelVisible: true,
          title,
        });
        tradePriceLinesRef.current.push(pl);
      } catch {
        // ignore if main series temporarily detached
      }
    };

    const matchingOpenTrades = simTrades.filter(
      (t) => t.status === 'OPEN' && matchesChartSym(t.symbol, t.source)
    );
    const liveMarkPrice = candles[candles.length - 1]?.c || 0;
    for (const t of matchingOpenTrades) {
      const isLong = t.side === 'LONG';
      const markPrice = liveMarkPrice || t.entryPrice;
      const usdInr = 84.5;
      const title = formatQuickTradeLineTitle(t, markPrice, usdInr, settings.quickTradeShowPnl !== false);
      addPL(t.entryPrice, isLong ? '#10b981' : '#ef4444', title, 2, 0);
      addPL(t.stopLoss, '#f43f5e', 'SL', 1, 2);
      if (t.tp1Price && !t.tp1Executed) addPL(t.tp1Price, '#10b981', 'TP1', 1, 1);
      addPL(t.takeProfit, '#10b981', 'TP', 1, 2);
    }
    if (matchingOpenTrades.length >= 2) {
      const netPos = computeNetSymbolPosition(matchingOpenTrades, [], liveMarkPrice, 84.5);
      if (netPos && netPos.avgEntry != null) {
        addPL(
          netPos.avgEntry,
          '#38bdf8',
          `NET AVG (${formatLotQty(netPos.netQty)})`,
          2,
          1
        );
      }
    }

    for (const o of simOrders) {
      if (!matchesChartSym(o.symbol, o.source)) continue;
      addPL(
        o.triggerPrice,
        '#f59e0b',
        `${o.orderType === 'STOP_CONDITIONAL' ? 'STOP' : 'LIMIT'} ${o.side}`,
        1,
        3
      );
    }

    for (const al of simAlerts) {
      if (!al.active || (al.conditionKind || 'PRICE') !== 'PRICE' || al.targetPrice <= 0 || !matchesChartSym(al.symbol, al.source)) continue;
      addPL(al.targetPrice, '#eab308', `Alert ${al.direction === 'ABOVE' ? '≥' : '≤'}`, 1, 3);
    }

    for (const h of holdings) {
      if (h.qty <= 0 || !matchesChartSym(h.symbol, h.source)) continue;
      addPL(h.avgCost, '#3b82f6', `Cost (${fv(h.qty)})`, 1, 1);
      if (h.targetPrice && h.targetPrice > 0) addPL(h.targetPrice, '#10b981', 'Spot TP', 1, 2);
      if (h.stopLoss && h.stopLoss > 0) addPL(h.stopLoss, '#ef4444', 'Spot SL', 1, 2);
    }

    return clearLines;
  }, [
    sym,
    src,
    tf,
    dataSource,
    settings.ctype,
    settings.quickTradeShowPnl,
    candles.length,
    candles[candles.length - 1]?.c,
    showTradeLines,
    simTrades,
    simOrders,
    simAlerts,
    holdings,
    matchesChartSym,
  ]);

  const activeBar = hover ? candles[hover.i] : candles[candles.length - 1];
  const barChg = activeBar && activeBar.o > 0 ? ((activeBar.c - activeBar.o) / activeBar.o) * 100 : 0;
  const barUp = activeBar ? activeBar.c >= activeBar.o : true;
  const barCls = barUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';

  const hoverPatterns = hover && res ? res.byIdx.get(hover.i) || [] : [];

  const patternGroupCounts = useMemo(() => {
    const counts = {} as Record<CandlePatternGroupId, number>;
    CANDLE_PATTERN_GROUPS.forEach((g) => {
      counts[g.id] = 0;
    });
    if (res) {
      for (const p of res.patterns) {
        const g = candlePatternGroup(p.name);
        counts[g] = (counts[g] || 0) + 1;
      }
    }
    return counts;
  }, [res]);

  const activePatternGroupCount = useMemo(
    () =>
      CANDLE_PATTERN_GROUPS.filter((g) => settings.patternGroups?.[g.id] !== false).length,
    [settings.patternGroups]
  );

  const activePaneCount = useMemo(() => {
    const list = (
      settings.panes && settings.panes.length
        ? settings.panes
        : settings.pane && settings.pane !== 'none'
          ? [settings.pane]
          : []
    ).filter((id) => id !== 'none');
    return Math.min(3, list.length);
  }, [settings.panes, settings.pane]);

  const mainChartHeightClass = useMemo(() => {
    if (activePaneCount === 0) {
      return 'h-[calc(100vh-76px)] [@supports(height:100dvh)]:h-[calc(100dvh-76px)] min-h-[560px]';
    }
    if (activePaneCount === 1) {
      return 'h-[calc(100vh-210px)] [@supports(height:100dvh)]:h-[calc(100dvh-210px)] min-h-[430px]';
    }
    return 'h-[calc(100vh-340px)] [@supports(height:100dvh)]:h-[calc(100dvh-340px)] min-h-[320px]';
  }, [activePaneCount]);

  return (
    <section
      ref={cardRef}
      className={
        pseudoFullscreen
          ? 'fixed inset-0 z-[100] w-screen h-screen bg-[var(--chart)] flex flex-col overflow-hidden'
          : nativeFullscreen
            ? 'w-screen h-screen bg-[var(--chart)] flex flex-col overflow-hidden'
            : 'rounded-xl border border-[var(--line)] bg-[var(--chart)] overflow-hidden flex flex-col'
      }
    >
      {/* Main Chart Row: TradingView Left Drawing Dock + Chart Canvas Area */}
      <div
        className={
          isChartFullscreen
            ? 'flex w-full flex-1 min-h-0 bg-[var(--chart)]'
            : `flex w-full ${mainChartHeightClass} bg-[var(--chart)]`
        }
      >
        {candles.length > 0 && drawPanelOpen && (
          <aside
            aria-label="Chart drawing tools"
            className="w-10 shrink-0 border-r border-[var(--line)] bg-[var(--panel)]/95 flex flex-col items-center py-1.5 gap-1 overflow-y-auto no-scrollbar z-20"
          >
            {(
              [
                { id: 'none', label: 'Cursor / Pan (Esc)', Icon: MousePointer2 },
                { id: 'line', label: 'Trend Line (Drag)', Icon: TrendingUp },
                { id: 'ray', label: 'Trend Ray (Extends Right)', Icon: MoveUpRight },
                { id: 'hline', label: 'Horizontal Line (Click)', Icon: Minus },
                { id: 'vline', label: 'Vertical Line (Click)', Icon: SeparatorVertical },
                { id: 'box', label: 'Rectangle / Zone Box (Drag)', Icon: Square },
                { id: 'channel', label: 'Parallel Channel (Drag then Click)', Icon: Columns },
                { id: 'arrow', label: 'Arrow (Drag)', Icon: ArrowUpRight },
                { id: 'fib', label: 'Fib Retracement (Drag or Shift+Drag)', Icon: Percent },
                { id: 'measure', label: 'Price & Bar Ruler (Drag)', Icon: Ruler },
                { id: 'long', label: 'Risk/Reward 2R Box (Drag up=Long, down=Short)', Icon: Target },
                { id: 'brush', label: 'Freehand Brush (Drag)', Icon: Brush },
                { id: 'text', label: 'Text Annotation (Click)', Icon: Type },
                { id: 'eraser', label: 'Eraser (Click a drawing to delete)', Icon: Eraser },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = activeTool === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={active}
                  onClick={() => {
                    draftDrawingRef.current = null;
                    channelPendingRef.current = null;
                    hoveredDrawingIdRef.current = null;
                    setChannelStepTwo(false);
                    setTextPopover(null);
                    setActiveTool(active && id !== 'none' ? 'none' : id);
                  }}
                  className={`w-7 h-7 flex items-center justify-center rounded-lg transition-colors cursor-pointer shrink-0 ${
                    active
                      ? id === 'eraser'
                        ? 'bg-rose-600 text-white shadow-xs'
                        : 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}

            <div className="w-6 h-px bg-[var(--line)] my-0.5 shrink-0" />

            {/* Color Picker Swatches */}
            <div className="grid grid-cols-2 gap-1 p-0.5 shrink-0" title="Drawing color">
              {DRAWING_COLORS.slice(0, 6).map((c) => {
                const selected = drawColor === c.hex;
                return (
                  <button
                    key={c.hex}
                    type="button"
                    title={`Color: ${c.name}`}
                    aria-label={`Select color ${c.name}`}
                    onClick={() => setDrawColor(c.hex)}
                    className={`w-2.5 h-2.5 rounded-full cursor-pointer transition-transform ${c.bgClass} ${
                      selected ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white scale-110' : 'opacity-80 hover:opacity-100'
                    }`}
                  />
                );
              })}
            </div>

            <div className="w-6 h-px bg-[var(--line)] my-0.5 shrink-0" />

            {/* Show / Hide Drawings */}
            <button
              type="button"
              onClick={() => setShowDrawings((v) => !v)}
              title={showDrawings ? 'Hide all drawings' : 'Show all drawings'}
              aria-label={showDrawings ? 'Hide all drawings' : 'Show all drawings'}
              className={`w-7 h-7 flex items-center justify-center rounded-lg transition-colors cursor-pointer shrink-0 ${
                showDrawings
                  ? 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  : 'bg-amber-500/20 text-amber-500'
              }`}
            >
              {showDrawings ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            </button>

            {/* Undo Last Drawing */}
            {currentDrawings.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setDrawingsByKey((prev) => {
                    const list = prev[drawingKey] || [];
                    if (!list.length) return prev;
                    return { ...prev, [drawingKey]: list.slice(0, -1) };
                  });
                }}
                title="Undo last drawing"
                aria-label="Undo last drawing"
                className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Clear All Drawings on Chart */}
            {currentDrawings.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  draftDrawingRef.current = null;
                  channelPendingRef.current = null;
                  drawingOriginRef.current = null;
                  hoveredDrawingIdRef.current = null;
                  setChannelStepTwo(false);
                  setDrawingsByKey((prev) => {
                    const next = { ...prev };
                    delete next[drawingKey];
                    return next;
                  });
                }}
                title={`Clear all ${currentDrawings.length} drawings on this chart`}
                aria-label="Clear all drawings"
                className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setDrawPanelOpen(false)}
              title="Collapse drawing dock"
              aria-label="Collapse drawing dock"
              className="w-7 h-6 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </aside>
        )}

        <div
          className="relative flex-1 min-w-0 h-full bg-[var(--chart)]"
          onContextMenu={(e) => {
            if (!candles.length || !lwRef.current.chart || !lwRef.current.main) return;
            const targetEl = e.target as Node | null;
            if (
              (controlsBarRef.current && targetEl && controlsBarRef.current.contains(targetEl)) ||
              (ctxMenuRef.current && targetEl && ctxMenuRef.current.contains(targetEl))
            ) {
              return;
            }
            const hostEl = lwcHostRef.current;
            if (!hostEl) return;
            const rect = hostEl.getBoundingClientRect();
            const relX = e.clientX - rect.left;
            const relY = e.clientY - rect.top;
            const plotH = rect.height - (lwRef.current.chart.timeScale()?.height() || 26);
            if (relX < 0 || relY < 0 || relX > rect.width || relY > plotH) return;
            const priceRaw = Number(lwRef.current.main.coordinateToPrice(relY));
            if (!Number.isFinite(priceRaw) || priceRaw <= 0) return;
            const snappedPrice = Number(
              priceRaw.toFixed(priceRaw >= 1000 ? 2 : priceRaw >= 1 ? 4 : 6)
            );
            const logicalRaw = Number(lwRef.current.chart.timeScale().coordinateToLogical(relX));
            const barIdx = clamp(
              Number.isFinite(logicalRaw) ? Math.round(logicalRaw) : candles.length - 1,
              0,
              candles.length - 1
            );
            e.preventDefault();
            setCtxMenu({
              x: relX,
              y: relY,
              price: snappedPrice,
              barIdx,
              barTime: candles[barIdx]?.t ?? candles[candles.length - 1].t,
            });
          }}
        >
          <canvas
            ref={bgCvRef}
            className="absolute inset-0 z-0 pointer-events-none"
            aria-hidden="true"
          />
          <div ref={lwcHostRef} className="relative z-[1] w-full h-full" />

          {/* 1-Click Quick Trade Execution Widget on Chart */}
          {settings.quickTradeOn !== false && candles.length > 0 && (() => {
            const quote = deriveBidAskQuote(candles, groupedBook, src);
            const lastClose = candles[candles.length - 1]?.c || 0;
            const bid = quote ? quote.bid : lastClose;
            const ask = quote ? quote.ask : lastClose;
            const minLot = resolveMinLotSize(sym, src, lastClose);
            const lotMode = settings.quickTradeLotMode || 'mult';
            const lotMult = settings.quickTradeLotMult || 1;
            const qty = resolveTradeLotSize(sym, src, lastClose, {
              quickTradeLotMode: lotMode,
              quickTradeLotMult: lotMult,
              quickTradeDefaultLot: settings.quickTradeDefaultLot,
            });
            const leverage = settings.quickTradeLeverage || 150;
            const currency = src === 'nse' ? 'INR' : 'USD';
            const fxDiv = currency === 'INR' ? 84.5 : 1;
            const buyNotionalUsd = (ask * qty) / fxDiv;
            const buyMarginNeeded = buyNotionalUsd / leverage;
            const buyEntryFeeUsd = Number(
              ((buyNotionalUsd * DEFAULT_TAKER_FEE_PCT) / 100).toFixed(2)
            );
            const sellNotionalUsd = (bid * qty) / fxDiv;
            const sellMarginNeeded = sellNotionalUsd / leverage;
            const sellEntryFeeUsd = Number(
              ((sellNotionalUsd * DEFAULT_TAKER_FEE_PCT) / 100).toFixed(2)
            );

            const slTpOn = settings.quickTradeSlTpOn !== false;
            const slPct = settings.quickTradeSlPct ?? 1.5;
            const tpPct = settings.quickTradeTpPct ?? 3.0;

            const buyTargets = slTpOn ? computeTpSlPrices(ask, 'LONG', slPct, tpPct) : {};
            const sellTargets = slTpOn ? computeTpSlPrices(bid, 'SHORT', slPct, tpPct) : {};

            const handleBuy = async () => {
              try {
                await openSimTrade({
                  symbol: sym,
                  source: src,
                  side: 'LONG',
                  qty,
                  entryPrice: ask,
                  stopLoss: buyTargets.slPrice,
                  takeProfit: buyTargets.tpPrice,
                  leverage,
                  feePaidUsd: buyEntryFeeUsd,
                  marginUsedUsd: buyMarginNeeded,
                  currency,
                  notes: `1-Click Quick Trade LONG (${leverage}x${slTpOn ? `, SL:${slPct}%, TP:${tpPct}%` : ''})`,
                });
                onToast(`Quick Trade: Bought ${formatLotQty(qty)} ${sym} @ ${fp(ask)} (${leverage}x · Fee -$${buyEntryFeeUsd.toFixed(2)})`);
              } catch (err: any) {
                onToast(err?.message || 'Failed to execute quick trade');
              }
            };

            const handleSell = async () => {
              try {
                await openSimTrade({
                  symbol: sym,
                  source: src,
                  side: 'SHORT',
                  qty,
                  entryPrice: bid,
                  stopLoss: sellTargets.slPrice,
                  takeProfit: sellTargets.tpPrice,
                  leverage,
                  feePaidUsd: sellEntryFeeUsd,
                  marginUsedUsd: sellMarginNeeded,
                  currency,
                  notes: `1-Click Quick Trade SHORT (${leverage}x${slTpOn ? `, SL:${slPct}%, TP:${tpPct}%` : ''})`,
                });
                onToast(`Quick Trade: Sold ${formatLotQty(qty)} ${sym} @ ${fp(bid)} (${leverage}x · Fee -$${sellEntryFeeUsd.toFixed(2)})`);
              } catch (err: any) {
                onToast(err?.message || 'Failed to execute quick trade');
              }
            };

            const activeSymbolTrades = simTrades.filter(
              (t) => t.status === 'OPEN' && matchesChartSym(t.symbol, t.source)
            );

            const qtLeftClass =
              leftHudBucket === 104
                ? 'left-[104px]'
                : leftHudBucket === 88
                ? 'left-[88px]'
                : leftHudBucket === 74
                ? 'left-[74px]'
                : 'left-[64px]';

            if (!quickTradeExpanded) {
              return (
                <button
                  type="button"
                  onClick={() => toggleQuickTradeExpanded(true)}
                  title="Show Buy / Sell Quick Trade buttons"
                  aria-label="Show Buy / Sell Quick Trade buttons"
                  className={`absolute top-2 ${qtLeftClass} z-30 w-7 h-7 rounded-md border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-md text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer flex items-center justify-center`}
                >
                  <ChevronDown className="w-4 h-4" />
                  {activeSymbolTrades.length > 0 && (
                    <span className="absolute -top-1 -right-1 px-1 rounded-full bg-blue-600 text-white font-mono text-[8px] leading-tight">
                      {activeSymbolTrades.length}
                    </span>
                  )}
                </button>
              );
            }

            return (
              <div className={`absolute top-2 ${qtLeftClass} z-30 flex flex-col gap-1 p-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-xl text-xs w-[204px] max-w-[calc(100%-5.5rem)]`}>
                {/* 1-Click Compact Buy / Sell Buttons + Control Icon + Hide Toggle */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleSell}
                    className="flex-1 px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white font-bold text-[11px] shadow-xs cursor-pointer flex flex-col items-center leading-tight"
                  >
                    <span>SELL</span>
                    <span className="font-mono text-[9px] opacity-90">{fp(bid)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleBuy}
                    className="flex-1 px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white font-bold text-[11px] shadow-xs cursor-pointer flex flex-col items-center leading-tight"
                  >
                    <span>BUY</span>
                    <span className="font-mono text-[9px] opacity-90">{fp(ask)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartPositionsOpen(!chartPositionsOpen)}
                    title={chartPositionsOpen ? "Close Live Trade Control" : "Control Open Live Trades"}
                    className={`relative px-1.5 py-1.5 rounded border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
                      activeSymbolTrades.length > 0
                        ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400 font-bold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    {activeSymbolTrades.length > 0 && (
                      <span className="absolute -top-1 -right-1 px-1 rounded-full bg-blue-600 text-white font-mono text-[8px] leading-none">
                        {activeSymbolTrades.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleQuickTradeExpanded(false)}
                    title="Hide Buy / Sell buttons"
                    aria-label="Hide Buy / Sell buttons"
                    className="px-1 py-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer flex items-center justify-center shrink-0"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Open Positions Control Drawer */}
                {chartPositionsOpen && (
                  <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="font-semibold uppercase tracking-wider text-slate-400">
                        Open Trades ({activeSymbolTrades.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => setChartPositionsOpen(false)}
                        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>

                    {activeSymbolTrades.length === 0 ? (
                      <div className="py-2 text-center text-slate-400 text-[10px] italic">
                        No open trades for {sym}
                      </div>
                    ) : (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                        {activeSymbolTrades.length >= 2 && (() => {
                          const netPos = computeNetSymbolPosition(activeSymbolTrades, [], lastClose, 84.5);
                          if (!netPos) return null;
                          const netParts = formatNetPositionLineParts(netPos, settings.quickTradeShowPnl !== false);
                          return (
                            <div className="p-1.5 rounded-lg border border-blue-500/30 bg-blue-500/5 space-y-0.5 text-[10px]">
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-bold text-slate-700 dark:text-slate-200 font-mono">
                                  {netParts.sideTag} · {netParts.qtyText}
                                </span>
                                {netPos.avgEntry != null && (
                                  <span className="font-mono text-[9.5px] text-slate-400">
                                    Avg {fp(netPos.avgEntry)}
                                  </span>
                                )}
                              </div>
                              <div className={`font-mono font-bold text-[10.5px] ${netParts.isProfit ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                {netParts.returnText}
                              </div>
                            </div>
                          );
                        })()}
                        {activeSymbolTrades.map((t) => {
                          const mtm = computeSimTradeMtm(t, lastClose, 84.5);
                          const isLong = t.side === 'LONG';
                          const pnlCol = mtm.pnlUsd >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
                          const isEditing = editingTradeId === t.id;

                          return (
                            <div
                              key={t.id}
                              className="p-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5 text-[10.5px]"
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1">
                                    <span className={`px-1 py-0.2 rounded font-bold text-[9px] text-white ${isLong ? 'bg-emerald-600' : 'bg-rose-600'}`}>
                                      {t.side}
                                    </span>
                                    <span className="font-mono text-blue-600 dark:text-blue-400">{t.leverage}×</span>
                                    <span className="font-mono font-medium">{formatLotQty(t.qty)}</span>
                                  </div>
                                  <div className={`font-mono font-bold ${pnlCol} text-[11px]`}>
                                    {formatSignedUsd(mtm.pnlUsd)} ({mtm.roePct >= 0 ? '+' : ''}{mtm.roePct.toFixed(1)}%)
                                  </div>
                                </div>

                                {/* Action Buttons: BE, Edit TP/SL, 50% Close, Full Close */}
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await updateSimTradeTargets(t.id, { stopLoss: t.entryPrice });
                                        onToast(`Moved SL to BE (${fp(t.entryPrice)})`);
                                      } catch (err: any) {
                                        onToast(err?.message || 'Failed to update SL');
                                      }
                                    }}
                                    title="Move Stop Loss to Break-Even"
                                    className="px-1.5 py-0.5 rounded border border-blue-500/40 text-[9.5px] font-mono font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 cursor-pointer"
                                  >
                                    BE
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isEditing) {
                                        setEditingTradeId(null);
                                      } else {
                                        setEditingTradeId(t.id);
                                        setEditSlPrice(t.stopLoss ? String(t.stopLoss) : '');
                                        setEditTpPrice(t.takeProfit ? String(t.takeProfit) : '');
                                      }
                                    }}
                                    title="Modify TP & SL"
                                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-semibold cursor-pointer transition-colors ${
                                      isEditing
                                        ? 'border-amber-500 bg-amber-500 text-white'
                                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    TP/SL
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        const exitFeeUsd = Number((mtm.estExitFeeUsd * 0.5).toFixed(2));
                                        await partialCloseSimTrade(t, 50, lastClose, mtm.grossPnlUsd * 0.5, {
                                          feeUsd: exitFeeUsd,
                                        });
                                        onToast(`Closed 50% (${formatSignedUsd(mtm.pnlUsd * 0.5)} net)`);
                                      } catch (err: any) {
                                        onToast(err?.message || 'Failed to partially close');
                                      }
                                    }}
                                    title="Close 50%"
                                    className="px-1.5 py-0.5 rounded border border-amber-500/40 text-[9.5px] font-mono font-semibold text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
                                  >
                                    50%
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        const exitFeeUsd = Number(mtm.estExitFeeUsd.toFixed(2));
                                        await closeSimTrade(t, lastClose, mtm.grossPnlUsd, exitFeeUsd);
                                        onToast(`Closed trade @ ${fp(lastClose)} (${formatSignedUsd(mtm.pnlUsd)} net)`);
                                      } catch (err: any) {
                                        onToast(err?.message || 'Failed to close');
                                      }
                                    }}
                                    title="Market Close"
                                    className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[9.5px] font-mono font-semibold cursor-pointer"
                                  >
                                    ✕
                                  </button>
                                </div>
                              </div>

                              {/* Inline TP / SL Modification Drawer */}
                              {isEditing && (
                                <div className="mt-1 pt-1.5 border-t border-amber-500/30 bg-amber-50/40 dark:bg-amber-950/20 p-2 rounded-md space-y-2 text-[10px]">
                                  <div className="font-semibold text-amber-700 dark:text-amber-300">
                                    Targets for {t.side}
                                  </div>
                                  <div className="space-y-1">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-slate-500 font-mono">SL:</span>
                                      <input
                                        type="number"
                                        step="any"
                                        placeholder="SL Price"
                                        value={editSlPrice}
                                        onChange={(e) => setEditSlPrice(e.target.value)}
                                        className="w-32 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[10px]"
                                      />
                                    </div>
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-slate-500 font-mono">TP:</span>
                                      <input
                                        type="number"
                                        step="any"
                                        placeholder="TP Price"
                                        value={editTpPrice}
                                        onChange={(e) => setEditTpPrice(e.target.value)}
                                        className="w-32 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[10px]"
                                      />
                                    </div>
                                  </div>
                                  <div className="flex items-center justify-end gap-1 pt-1">
                                    <button
                                      type="button"
                                      onClick={() => setEditingTradeId(null)}
                                      className="px-1.5 py-0.5 rounded border border-slate-200 text-slate-600 dark:text-slate-300 cursor-pointer text-[9.5px]"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          const parsedSl = editSlPrice.trim() ? Number(editSlPrice) : null;
                                          const parsedTp = editTpPrice.trim() ? Number(editTpPrice) : null;
                                          await updateSimTradeTargets(t.id, {
                                            stopLoss: parsedSl && parsedSl > 0 ? parsedSl : null,
                                            takeProfit: parsedTp && parsedTp > 0 ? parsedTp : null,
                                          });
                                          setEditingTradeId(null);
                                          onToast(`Updated targets`);
                                        } catch (err: any) {
                                          onToast(err?.message || 'Failed to save');
                                        }
                                      }}
                                      className="px-2 py-0.5 rounded bg-blue-600 text-white font-semibold cursor-pointer text-[9.5px]"
                                    >
                                      Save
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Top-Left Stacked HUD: Hovered OHLCV Strip + Benchmark Comparison */}
          <div
            className={`absolute top-2 z-20 flex flex-col items-start gap-1 pointer-events-none ${
              settings.quickTradeOn !== false && candles.length > 0
                ? quickTradeExpanded
                  ? leftHudBucket === 104
                    ? 'left-[316px] max-w-[calc(100%-28rem)]'
                    : leftHudBucket === 88
                    ? 'left-[300px] max-w-[calc(100%-27rem)]'
                    : leftHudBucket === 74
                    ? 'left-[286px] max-w-[calc(100%-26rem)]'
                    : 'left-[276px] max-w-[calc(100%-25.5rem)]'
                  : leftHudBucket === 104
                  ? 'left-[140px] max-w-[calc(100%-17rem)]'
                  : leftHudBucket === 88
                  ? 'left-[124px] max-w-[calc(100%-16rem)]'
                  : leftHudBucket === 74
                  ? 'left-[110px] max-w-[calc(100%-15rem)]'
                  : 'left-[100px] max-w-[calc(100%-14.5rem)]'
                : leftHudBucket === 104
                ? 'left-[104px] max-w-[calc(100%-14.5rem)]'
                : leftHudBucket === 88
                ? 'left-[88px] max-w-[calc(100%-13.5rem)]'
                : leftHudBucket === 74
                ? 'left-[74px] max-w-[calc(100%-12.5rem)]'
                : 'left-[64px] max-w-[calc(100%-12rem)]'
            }`}
          >
            {candles.length > 0 && activeBar && (
              <div className="hidden sm:inline-flex items-center gap-2 px-2 py-0.5 rounded-md bg-[var(--chart)]/85 backdrop-blur-xs border border-slate-200/60 dark:border-slate-800/70 font-mono text-[10.5px] tabular-nums text-slate-600 dark:text-slate-300 shadow-2xs truncate max-w-full">
                <span className="text-slate-400">O</span>
                <span className="text-slate-800 dark:text-slate-100">{fp(activeBar.o)}</span>
                <span className="text-slate-400">H</span>
                <span className="text-slate-800 dark:text-slate-100">{fp(activeBar.h)}</span>
                <span className="text-slate-400">L</span>
                <span className="text-slate-800 dark:text-slate-100">{fp(activeBar.l)}</span>
                <span className="text-slate-400">C</span>
                <span className={`font-semibold ${barCls}`}>{fp(activeBar.c)}</span>
                <span className={`font-semibold ${barCls}`}>
                  {barChg >= 0 ? '+' : ''}
                  {barChg.toFixed(2)}%
                </span>
                <span className="text-slate-400">V</span>
                <span className="text-slate-700 dark:text-slate-200">{fv(activeBar.v)}</span>
                {hover && (
                  <span className="text-slate-400 hidden md:inline">
                    · {fmtT(activeBar.t, chartTz)}
                  </span>
                )}
              </div>
            )}

            {/* Relative Benchmark Comparison Readout Strip */}
            {compareConfig && (
              <div className="pointer-events-auto flex items-center gap-2 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 shadow-sm text-[11px] font-mono">
                <GitCompareArrows className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  vs {compareConfig.label}
                </span>
                {compareLoading ? (
                  <span className="text-slate-400">Loading…</span>
                ) : compareError ? (
                  <span className="text-rose-500 truncate max-w-[140px]">{compareError}</span>
                ) : compareSeriesData ? (
                  <>
                    <span
                      className={`font-semibold tabular-nums ${
                        (compareSeriesData.compPct ?? 0) >= 0
                          ? 'text-purple-600 dark:text-purple-400'
                          : 'text-rose-500'
                      }`}
                    >
                      {(compareSeriesData.compPct ?? 0) >= 0 ? '+' : ''}
                      {compareSeriesData.compPct?.toFixed(2)}%
                    </span>
                    {compareSeriesData.spreadPct != null && (
                      <span
                        className={`tabular-nums ${
                          compareSeriesData.spreadPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        · α {compareSeriesData.spreadPct >= 0 ? '+' : ''}
                        {compareSeriesData.spreadPct.toFixed(2)}%
                      </span>
                    )}
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={() => setCompareConfig(null)}
                  title="Remove benchmark comparison"
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* Live Chart Technical Analysis Strip (24-Indicator Consensus, Regime, 4x HTF, Divergence & 1σ Move) */}
            {!settings.cleanChart && settings.chartRegimeHudOn && chartForecast && (() => {
              const ic = chartForecast.indicatorSummary;
              const tot = Math.max(1, ic.totalCount);
              const bullW = (ic.bullishCount / tot) * 60;
              const neuW = (ic.neutralCount / tot) * 60;
              const bearW = Math.max(0, 60 - bullW - neuW);
              const biasCls =
                chartForecast.bias === 'BULLISH'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : chartForecast.bias === 'BEARISH'
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-amber-600 dark:text-amber-400';
              return (
                <div className="pointer-events-auto hidden md:inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-md bg-[var(--chart)]/90 backdrop-blur-xs border border-slate-200/70 dark:border-slate-800/80 shadow-2xs text-[10px] font-mono tabular-nums max-w-full">
                  <span className={`font-bold ${biasCls}`}>
                    {chartForecast.bias} ({chartForecast.confidencePct}%)
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="inline-flex items-center gap-1.5" title="24-Indicator Live Consensus (Buy / Neutral / Sell)">
                    <svg width="60" height="5" viewBox="0 0 60 5" className="rounded-full overflow-hidden shrink-0">
                      <rect x="0" y="0" width={bullW} height="5" fill="#10b981" />
                      <rect x={bullW} y="0" width={neuW} height="5" fill="#f59e0b" />
                      <rect x={bullW + neuW} y="0" width={bearW} height="5" fill="#ef4444" />
                    </svg>
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{ic.bullishCount}B</span>
                    <span className="text-slate-400">{ic.neutralCount}N</span>
                    <span className="text-rose-500 font-semibold">{ic.bearishCount}S</span>
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="text-slate-700 dark:text-slate-200">
                    {chartForecast.situation.regime}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span
                    className={
                      chartForecast.htfAlignment.trendBias === 'BULLISH'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : chartForecast.htfAlignment.trendBias === 'BEARISH'
                          ? 'text-rose-500'
                          : 'text-slate-500'
                    }
                  >
                    {chartForecast.htfAlignment.tfLabel}: {chartForecast.htfAlignment.trendBias}
                  </span>
                  {chartForecast.divergence.kind !== 'None' && (
                    <>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span
                        className={`font-semibold ${
                          chartForecast.divergence.strength >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-500'
                        }`}
                      >
                        {chartForecast.divergence.kind}
                      </span>
                    </>
                  )}
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="text-slate-500 dark:text-slate-400">
                    1σ ±{chartForecast.expectedMove.oneSigmaPct.toFixed(2)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ forecastOverlayOn: !settings.forecastOverlayOn })}
                    title="Toggle on-chart forecast cone"
                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold cursor-pointer ${
                      settings.forecastOverlayOn
                        ? 'border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    Cone
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ autoFibOn: !settings.autoFibOn })}
                    title="Toggle Auto-Fibonacci levels"
                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold cursor-pointer ${
                      settings.autoFibOn
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    Fib
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ volAnalysisOn: !settings.volAnalysisOn })}
                    title="Toggle Volume Climax, Absorption & HVN/LVN overlay"
                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold cursor-pointer ${
                      settings.volAnalysisOn
                        ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    Vol
                  </button>
                </div>
              );
            })()}

            {/* Live Chart Volume Pressure & Price-Vol Divergence Strip */}
            {!settings.cleanChart && (settings.volAnalysisOn || settings.chartRegimeHudOn || settings.pvDivOn) && chartVolAnalysis && (() => {
              const buyW = Math.round((chartVolAnalysis.buyVolPct / 100) * 44);
              const sellW = Math.max(0, 44 - buyW);
              const rvolCls =
                chartVolAnalysis.rvolTier === 'Climax'
                  ? 'text-amber-600 dark:text-amber-400 font-bold'
                  : chartVolAnalysis.rvolTier === 'High'
                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                    : chartVolAnalysis.rvolTier === 'Dry'
                      ? 'text-slate-400'
                      : 'text-slate-700 dark:text-slate-200';
              const cvdCls =
                chartVolAnalysis.cvdTrend === 'Rising' || chartVolAnalysis.cvdTrend === 'Bull Div'
                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                  : 'text-rose-500 font-semibold';
              const pvCls =
                pvDivReport?.bias === 'bull'
                  ? 'text-cyan-600 dark:text-cyan-400 font-semibold'
                  : pvDivReport?.bias === 'bear'
                    ? 'text-rose-500 font-semibold'
                    : 'text-slate-500 dark:text-slate-400';
              return (
                <div className="pointer-events-auto hidden md:inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-md bg-[var(--chart)]/90 backdrop-blur-xs border border-slate-200/70 dark:border-slate-800/80 shadow-2xs text-[10px] font-mono tabular-nums max-w-full">
                  <span className="font-semibold text-cyan-600 dark:text-cyan-400">
                    {chartVolAnalysis.regimeLabel}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className={rvolCls} title="20-bar Relative Volume">
                    RVOL {chartVolAnalysis.rvolNow.toFixed(2)}× ({chartVolAnalysis.rvolTier})
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="inline-flex items-center gap-1.5" title="Estimated 20-bar Buy vs Sell Volume Pressure">
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                      {chartVolAnalysis.buyVolPct.toFixed(0)}%B
                    </span>
                    <svg width="44" height="5" viewBox="0 0 44 5" className="rounded-full overflow-hidden shrink-0">
                      <rect x="0" y="0" width={buyW} height="5" fill="#10b981" />
                      <rect x={buyW} y="0" width={sellW} height="5" fill="#ef4444" />
                    </svg>
                    <span className="text-rose-500 font-semibold">
                      {chartVolAnalysis.sellVolPct.toFixed(0)}%S
                    </span>
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className={cvdCls} title="Cumulative Volume Delta trend / divergence">
                    CVD {chartVolAnalysis.cvdTrend}
                  </span>
                  {pvDivReport && (
                    <>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className={pvCls} title={pvDivReport.summaryDetail}>
                        PV Div: {pvDivReport.statusLabel} ({pvDivReport.spreadSigma >= 0 ? '+' : ''}
                        {pvDivReport.spreadSigma.toFixed(1)}σ)
                      </span>
                    </>
                  )}
                  {chartVolAnalysis.hvnPrices[0] != null && (
                    <>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-slate-600 dark:text-slate-300">
                        HVN1 {fp(chartVolAnalysis.hvnPrices[0])}
                      </span>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ pvDivOn: !settings.pvDivOn })}
                    title="Toggle Price-Volume Divergence lines on chart"
                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold cursor-pointer ${
                      settings.pvDivOn
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    PV Div
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ vpOn: !settings.vpOn })}
                    title="Toggle Volume Profile histogram"
                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold cursor-pointer ${
                      settings.vpOn
                        ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    VP
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ showAvwap: !settings.showAvwap })}
                    title="Toggle Swing-Anchored VWAP"
                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold cursor-pointer ${
                      settings.showAvwap
                        ? 'border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    AVWAP
                  </button>
                </div>
              );
            })()}
          </div>

          {/* Chart Right-Click Price & Bar Context Menu */}
          {ctxMenu && (
            <div
              ref={ctxMenuRef}
              className="absolute z-40 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-1.5 text-xs space-y-0.5"
              style={{
                left: clamp(ctxMenu.x, 8, Math.max(20, (lwcHostRef.current?.clientWidth || 600) - 236)),
                top: clamp(ctxMenu.y, 8, Math.max(20, (lwcHostRef.current?.clientHeight || 420) - 265)),
              }}
            >
              <div className="px-2 py-1 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 font-mono text-[11px]">
                <span className="font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {fp(ctxMenu.price)}
                </span>
                <span className="text-[10px] text-slate-400 truncate">
                  {fmtT(ctxMenu.barTime, chartTz)}
                </span>
              </div>

              <button
                type="button"
                onClick={async () => {
                  const liveC = candles[candles.length - 1]?.c ?? ctxMenu.price;
                  const dir = ctxMenu.price >= liveC ? 'ABOVE' : 'BELOW';
                  await addSimAlert({
                    symbol: sym,
                    source: src,
                    targetPrice: ctxMenu.price,
                    direction: dir,
                    label: `Chart (${tf})`,
                    sound: true,
                  });
                  setCtxMenu(null);
                  onToast(`Alert set: ${sym} ${dir === 'ABOVE' ? '≥' : '≤'} ${fp(ctxMenu.price)}`);
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/30 text-amber-600 dark:text-amber-400 font-medium cursor-pointer text-left"
              >
                <Bell className="w-3.5 h-3.5 shrink-0" />
                <span>Set Alert @ {fp(ctxMenu.price)}</span>
              </button>

              {onSimulateFromChart && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onSimulateFromChart({ sym, src, entryPrice: ctxMenu.price, mode: 'replace' });
                      setCtxMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium cursor-pointer text-left"
                  >
                    <Play className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>Simulate @ Entry</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const liveC = candles[candles.length - 1]?.c ?? ctxMenu.price;
                      onSimulateFromChart({
                        sym,
                        src,
                        side: ctxMenu.price <= liveC ? 'LONG' : 'SHORT',
                        stopLoss: ctxMenu.price,
                        mode: 'levels',
                      });
                      setCtxMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 font-medium cursor-pointer text-left"
                  >
                    <Target className="w-3.5 h-3.5 shrink-0" />
                    <span>Send as Stop Loss</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const liveC = candles[candles.length - 1]?.c ?? ctxMenu.price;
                      onSimulateFromChart({
                        sym,
                        src,
                        side: ctxMenu.price >= liveC ? 'LONG' : 'SHORT',
                        takeProfit: ctxMenu.price,
                        mode: 'levels',
                      });
                      setCtxMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400 font-medium cursor-pointer text-left"
                  >
                    <Target className="w-3.5 h-3.5 shrink-0" />
                    <span>Send as Take Profit</span>
                  </button>
                </>
              )}

              {(() => {
                const openTradesForChart = simTrades.filter(
                  (t) => t.status === 'OPEN' && matchesChartSym(t.symbol, t.source)
                );
                if (openTradesForChart.length === 0) return null;
                const pos = openTradesForChart[0];
                return (
                  <div className="border-t border-slate-100 dark:border-slate-800 pt-0.5 space-y-0.5">
                    <div className="px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                      Active Position ({pos.side} {pos.leverage}×)
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await updateSimTradeTargets(pos.id, { stopLoss: ctxMenu.price });
                          setCtxMenu(null);
                          onToast(`Updated SL for ${pos.side} to ${fp(ctxMenu.price)}`);
                        } catch (err: any) {
                          onToast(err?.message || 'Failed to update SL');
                        }
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 font-medium cursor-pointer text-left"
                    >
                      <Target className="w-3.5 h-3.5 shrink-0" />
                      <span>Set Position SL @ {fp(ctxMenu.price)}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await updateSimTradeTargets(pos.id, { takeProfit: ctxMenu.price });
                          setCtxMenu(null);
                          onToast(`Updated TP for ${pos.side} to ${fp(ctxMenu.price)}`);
                        } catch (err: any) {
                          onToast(err?.message || 'Failed to update TP');
                        }
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400 font-medium cursor-pointer text-left"
                    >
                      <Target className="w-3.5 h-3.5 shrink-0" />
                      <span>Set Position TP @ {fp(ctxMenu.price)}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const liveC = candles[candles.length - 1]?.c ?? ctxMenu.price;
                          const mtm = computeSimTradeMtm(pos, liveC, 84.5);
                          const exitFeeUsd = Number(mtm.estExitFeeUsd.toFixed(2));
                          await closeSimTrade(pos, liveC, mtm.grossPnlUsd, exitFeeUsd);
                          setCtxMenu(null);
                          onToast(`Market closed ${pos.side} position @ ${fp(liveC)} (${formatSignedUsd(mtm.pnlUsd)} net)`);
                        } catch (err: any) {
                          onToast(err?.message || 'Failed to close position');
                        }
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 font-medium cursor-pointer text-left"
                    >
                      <X className="w-3.5 h-3.5 shrink-0" />
                      <span>Market Close Position</span>
                    </button>
                  </div>
                );
              })()}

              <div className="border-t border-slate-100 dark:border-slate-800 pt-0.5 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    const item: ChartDrawingItem = {
                      id: ++drawingSeqRef.current,
                      type: 'hline',
                      startLogical: ctxMenu.barIdx,
                      startPrice: ctxMenu.price,
                      endLogical: ctxMenu.barIdx,
                      endPrice: ctxMenu.price,
                      color: drawColor,
                    };
                    setShowDrawings(true);
                    setDrawingsByKey((prev) => ({
                      ...prev,
                      [drawingKey]: [...(prev[drawingKey] || []), item],
                    }));
                    setCtxMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer text-left"
                >
                  <Minus className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                  <span>Add Horizontal Line</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const txt = String(ctxMenu.price);
                    navigator.clipboard?.writeText(txt).catch(() => {});
                    setCtxMenu(null);
                    onToast(`Copied price ${txt}`);
                  }}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer text-left"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>Copy Price ({ctxMenu.price})</span>
                </button>
                {onReplayCutAt && (
                  <button
                    type="button"
                    onClick={() => {
                      onReplayCutAt(ctxMenu.barIdx + 1);
                      setCtxMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer text-left"
                  >
                    <Scissors className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>Cut Bar Replay Here</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Auto-hidden compact corner handle (when 2s / hover auto-hide collapses controls) */}
          {showChartControls && controlsIdleHidden && (
            <button
              type="button"
              onClick={() => setControlsIdleHidden(false)}
              title="Click to show chart tools & controls"
              aria-label="Show chart tools"
              className="absolute top-2 right-2 z-20 inline-flex items-center gap-1 h-[26px] px-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/85 dark:bg-slate-900/85 backdrop-blur-sm shadow-sm text-[11px] font-medium text-slate-600 dark:text-slate-300 opacity-65 hover:opacity-100 transition-opacity cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3 text-blue-600 dark:text-blue-400" />
              <span>Tools</span>
            </button>
          )}

          {/* Bottom-Right Floating Actions: >> Live Snap (when scrolled into history) & Exit Fullscreen */}
          <div className="absolute bottom-8 right-2 z-20 flex items-center gap-1.5">
            {(awayFromLive || autoScrollPaused) && candles.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  resumeAutoScroll();
                  lwRef.current.view.off = -2;
                  applyView();
                }}
                title="Jump back to latest live candle"
                aria-label="Snap to live candle"
                className="inline-flex items-center gap-1 h-[26px] px-2 rounded-lg border border-blue-500/40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm shadow-sm text-[11px] font-mono font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors cursor-pointer"
              >
                <ChevronsRight className="w-3.5 h-3.5" />
                <span>Live</span>
              </button>
            )}

            {isChartFullscreen && (!showChartControls || controlsIdleHidden || settings.controlGroups?.zoom === false) && (
              <button
                type="button"
                onClick={() => {
                  if (document.fullscreenElement === cardRef.current) {
                    document.exitFullscreen().catch(() => setNativeFullscreen(false));
                  }
                  setPseudoFullscreen(false);
                }}
                title="Exit fullscreen (F / Esc)"
                aria-label="Exit fullscreen"
                className="inline-flex items-center gap-1 h-[26px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 backdrop-blur-sm shadow-sm text-[11px] font-medium text-slate-700 dark:text-slate-200 opacity-75 hover:opacity-100 transition-opacity cursor-pointer"
              >
                <Minimize2 className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                <span>Exit</span>
              </button>
            )}
          </div>

          {/* Single Unified Tools Button (All Analysis, Indicators, Chart, Overlays, Macro, Draw & Sim) */}
          {showChartControls && !controlsIdleHidden && (() => {
            const activeCount = [
              !settings.cleanChart,
              (settings.panes?.length ?? (settings.pane && settings.pane !== 'none' ? 1 : 0)) > 0,
              drawPanelOpen,
              currentDrawings.length > 0 && showDrawings,
              compareConfig != null,
              replayCount != null,
            ].filter(Boolean).length;

            return (
              <div
                ref={controlsBarRef}
                className="absolute top-2 right-2 z-20 flex items-end justify-end pointer-events-auto"
              >
                <div className="relative" ref={chartMenuRef}>
                  <button
                    type="button"
                    onClick={() => {
                      const lastClose = candles[candles.length - 1]?.c ?? 0;
                      const coordP =
                        pointerYRef.current != null && lwRef.current.main?.coordinateToPrice
                          ? Number(lwRef.current.main.coordinateToPrice(pointerYRef.current))
                          : NaN;
                      const bestPrice =
                        Number.isFinite(coordP) && coordP > 0 ? coordP : activeBar?.c || lastClose;
                      setSimSnapPrice(
                        bestPrice > 0 ? Number(bestPrice.toFixed(bestPrice >= 100 ? 2 : 4)) : null
                      );
                      setChartMenuOpen((v) => !v);
                    }}
                    aria-expanded={chartMenuOpen}
                    title="Chart Tools (Analysis, Indicators, Timeframe, Overlays, Drawings, Replay & Simulator)"
                    aria-label="Chart Tools"
                    className={`relative overflow-hidden inline-flex items-center gap-1.5 h-[28px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm shadow-md text-[11px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap ${
                      chartMenuOpen || activeCount > 0 || autoHide2s
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="font-mono text-[10px] px-1 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                      {tf}
                    </span>
                    <span>Tools</span>
                    {activeCount > 0 && (
                      <span className="font-mono text-[10px] text-blue-600 dark:text-blue-400">
                        ({activeCount})
                      </span>
                    )}
                    <ChevronDown className="w-3 h-3 opacity-70 shrink-0" />
                    {autoHide2s && !chartMenuOpen && !toolbarMenuOpen && (
                      <span
                        key={countdownTick}
                        className="td-countdown-bar absolute bottom-0 left-0 right-0 h-[2px] bg-blue-500/80 pointer-events-none"
                      />
                    )}
                  </button>

                  {chartMenuOpen && (
                    <ChartToolsMenu
                      sym={sym}
                      src={src}
                      tf={tf}
                      theme={theme}
                      candles={candles}
                      sessions={sessions}
                      settings={settings}
                      onChangeTf={onChangeTf}
                      onUpdateSettings={onUpdateSettings}
                      onUpdateSessions={onUpdateSessions}
                      onClose={() => setChartMenuOpen(false)}
                      onHideControls={onHideControls}
                      onFitAll={fitAllView}
                      onResetView={resetChartView}
                      onExportPng={exportChartPng}
                      onToggleFullscreen={toggleChartFullscreen}
                      isFullscreen={isChartFullscreen}
                      autoScrollPaused={autoScrollPaused}
                      onJumpToLatest={() => {
                        resumeAutoScroll();
                        const n = candles.length || 120;
                        lwRef.current.view.off = 0;
                        lwRef.current.view.count = Math.min(lwRef.current.view.count || 120, n);
                        applyView();
                      }}
                      onOpenClusterModal={() => setIsClusterModalOpen(true)}
                      upcomingMacroEvents={upcomingMacroEvents}
                      macroNowMs={macroNowMs}
                      simSnapPrice={simSnapPrice}
                      onSimulateFromChart={onSimulateFromChart}
                      onSetPriceAlert={async (targetPrice) => {
                        const liveC = candles[candles.length - 1]?.c ?? 0;
                        if (!targetPrice || targetPrice <= 0) return;
                        const dir = targetPrice >= liveC ? 'ABOVE' : 'BELOW';
                        await addSimAlert({
                          symbol: sym,
                          source: src,
                          targetPrice,
                          direction: dir,
                          label: `Chart (${tf})`,
                          sound: true,
                        });
                        onToast(`Alert set: ${sym} ${dir === 'ABOVE' ? '≥' : '≤'} ${targetPrice}`);
                      }}
                      showDrawings={showDrawings}
                      onToggleShowDrawings={() => setShowDrawings((v) => !v)}
                      drawingsCount={currentDrawings.length}
                      drawPanelOpen={drawPanelOpen}
                      onToggleDrawPanel={() => setDrawPanelOpen((v) => !v)}
                      showTradeLines={showTradeLines}
                      onToggleTradeLines={setShowTradeLines}
                      replayCount={replayCount}
                      onReplayStart={onReplayStart}
                      onReplayTogglePick={onReplayTogglePick}
                      onReplayExit={onReplayExit}
                      compareConfig={compareConfig}
                      onSetCompareConfig={setCompareConfig}
                    />
                  )}
                </div>
              </div>
            );
          })()}

        {/* Bar Replay Floating Playback Dock */}
        {replayCount != null && candles.length > 0 && (
          <div className="absolute bottom-9 left-1/2 -translate-x-1/2 z-20 max-w-[96%] flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 shadow-xl text-xs">
            <div className="flex items-center gap-1.5 font-mono text-[11px]">
              <span className="font-semibold text-blue-600 dark:text-blue-400">REPLAY</span>
              <span className="text-slate-400">·</span>
              <span className="tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                {candles.length}/{totalCandlesCount ?? candles.length}
              </span>
              <span className="hidden md:inline text-slate-400">
                · {fmtT(candles[candles.length - 1].t, chartTz)}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onReplayStep?.(-1)}
                disabled={candles.length <= Math.min(20, totalCandlesCount ?? candles.length)}
                title="Step backward 1 bar"
                className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onReplayTogglePlay?.()}
                title={replayPlaying ? 'Pause replay' : 'Play forward'}
                className="p-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
              >
                {replayPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => onReplayStep?.(1)}
                disabled={totalCandlesCount != null && candles.length >= totalCandlesCount}
                title="Step forward 1 bar"
                className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
            </div>

            {totalCandlesCount != null && totalCandlesCount > 20 && (
              <input
                type="range"
                min={Math.min(20, totalCandlesCount)}
                max={totalCandlesCount}
                value={clamp(candles.length, Math.min(20, totalCandlesCount), totalCandlesCount)}
                onChange={(e) => onReplaySeek?.(Number(e.target.value))}
                aria-label="Replay bar position"
                className="w-24 sm:w-32 accent-blue-600 cursor-pointer"
              />
            )}

            <select
              value={replaySpeed}
              onChange={(e) => onReplaySpeedChange?.(Number(e.target.value))}
              aria-label="Replay playback speed"
              className="px-1.5 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {[1, 2, 5, 10].map((sp) => (
                <option key={sp} value={sp}>
                  {sp}x
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => onReplayTogglePick?.()}
              title="Click a candle on the chart to jump cut point"
              className={`flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer border transition-colors ${
                replayPickMode
                  ? 'border-blue-500 bg-blue-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Scissors className="w-3 h-3" />
              <span>Cut</span>
            </button>

            <button
              type="button"
              onClick={() => onReplayExit?.()}
              title="Exit replay and return to live feed"
              className="flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Live</span>
            </button>
          </div>
        )}

        {/* Active Drawing or Replay Cut Instruction */}
        {(activeTool !== 'none' || replayPickMode) && (
          <div
            className={`absolute ${replayCount != null ? 'bottom-20' : 'bottom-9'} left-1/2 -translate-x-1/2 z-20 pointer-events-none px-3 py-1 rounded-lg bg-slate-900/90 text-slate-100 border border-slate-700/60 text-[11px] font-sans shadow-md whitespace-nowrap`}
          >
            {replayPickMode
              ? 'Click any candle on chart to cut replay at that bar (Esc to cancel)'
              : channelStepTwo
                ? 'Move cursor & click on chart to set parallel channel width (Esc to cancel)'
                : activeTool === 'hline' || activeTool === 'vline'
                  ? 'Click anywhere on chart to place line (Esc to cancel)'
                  : activeTool === 'text'
                    ? 'Click on chart to place text note (Esc to cancel)'
                    : activeTool === 'eraser'
                      ? 'Click any drawing on chart to erase it (Esc to exit)'
                      : 'Click & drag on chart to draw (Esc to cancel)'}
          </div>
        )}

        {/* Inline Chart Text Annotation Popover */}
        {textPopover && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const val = textPopover.value.trim();
              if (val) {
                const item: ChartDrawingItem = {
                  id: ++drawingSeqRef.current,
                  type: 'text',
                  startLogical: textPopover.logical,
                  startPrice: textPopover.price,
                  endLogical: textPopover.logical,
                  endPrice: textPopover.price,
                  text: val,
                  color: drawColor,
                };
                setDrawingsByKey((prev) => ({
                  ...prev,
                  [drawingKey]: [...(prev[drawingKey] || []), item],
                }));
              }
              setTextPopover(null);
              setActiveTool('none');
              scheduleOverlay();
            }}
            className="absolute z-30 flex items-center gap-1.5 p-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl"
            style={{
              left: clamp(textPopover.x, 48, Math.max(52, (cvRef.current?.clientWidth || 500) - 240)),
              top: clamp(textPopover.y - 20, 12, Math.max(20, (cvRef.current?.clientHeight || 360) - 60)),
            }}
          >
            <input
              type="text"
              autoFocus
              value={textPopover.value}
              onChange={(e) => setTextPopover({ ...textPopover, value: e.target.value })}
              placeholder="Chart note (e.g. Breakout)..."
              className="w-40 px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
            >
              Add
            </button>
            <button
              type="button"
              onClick={() => {
                setTextPopover(null);
                setActiveTool('none');
              }}
              className="px-2 py-1 text-xs rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </form>
        )}

        <canvas
          ref={cvRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => finishPointerDrag(e, true)}
          onPointerCancel={(e) => finishPointerDrag(e, false)}
          className={`absolute inset-0 z-10 ${
            replayPickMode
              ? 'pointer-events-auto cursor-crosshair'
              : activeTool === 'eraser'
                ? 'pointer-events-auto cursor-pointer'
                : activeTool !== 'none' || shiftHeld
                  ? 'pointer-events-auto cursor-crosshair'
                  : 'pointer-events-none'
          }`}
          aria-hidden={!replayPickMode && activeTool === 'none' && !shiftHeld}
        />

        {/* Loading / Empty state overlay */}
        {!candles.length && (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center z-20 pointer-events-none">
            <div className="max-w-sm text-xs text-slate-500 dark:text-slate-400">
              {loading ? 'Fetching market history…' : errorMsg || 'Select a symbol to load candles.'}
            </div>
          </div>
        )}

        {/* Pattern hover tooltip */}
        {!settings.cleanChart && settings.chartPatternsOn && hover && hoverPatterns.length > 0 && cvRef.current && (
          <div
            className="absolute z-30 pointer-events-none w-64 td-card p-2.5 shadow-lg text-xs space-y-1"
            style={{
              left: clamp(hover.x + 16, 6, Math.max(20, (cvRef.current.clientWidth || 500) - 266)),
              top: clamp(
                hover.y - 90 < 6 ? hover.y + 18 : hover.y - 90,
                6,
                Math.max(20, (cvRef.current.clientHeight || 400) - 130)
              ),
            }}
          >
            <div className="font-mono text-[10px] text-slate-400">
              {fmtT(candles[hover.i].t, chartTz)}
            </div>
            {hoverPatterns.map((p, idx) => (
              <div key={`${p.name}-${idx}`} className="space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-semibold ${
                      p.dir > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : p.dir < 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    {p.dir > 0 ? '▲' : p.dir < 0 ? '▼' : '◆'} {p.name}
                  </span>
                  <span className="font-mono font-bold tabular-nums">{p.score}</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                  {DEF[p.name]?.d}
                </div>
              </div>
            ))}
          </div>
        )}
        </div>
      </div>

      {/* Synchronized Stacked Lower Study Panes (up to 3 active simultaneously) */}
      {[0, 1, 2].map((slotIdx) => (
        <div
          key={slotIdx}
          ref={(el) => {
            paneWrapRefs.current[slotIdx] = el;
          }}
          style={{ display: 'none' }}
          className="border-t border-[var(--line)] bg-[var(--chart)]"
        >
          <div className="px-3 py-1 flex items-center justify-between text-[11px] font-mono text-slate-500 border-b border-[var(--line)]">
            <span className="tabular-nums truncate">{paneLabels[slotIdx]}</span>
            <button
              type="button"
              onClick={() => {
                const curList = (
                  settings.panes && settings.panes.length
                    ? settings.panes
                    : settings.pane && settings.pane !== 'none'
                      ? [settings.pane]
                      : []
                ).filter((id) => id !== 'none');
                const nextList = curList.filter((_, idx) => idx !== slotIdx);
                onUpdateSettings({
                  panes: nextList,
                  pane: nextList[0] || 'none',
                });
              }}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0 ml-2"
            >
              Close
            </button>
          </div>
          <div className={`relative w-full ${isChartFullscreen ? 'h-[104px]' : 'h-[124px]'}`}>
            <div
              ref={(el) => {
                paneHostRefs.current[slotIdx] = el;
              }}
              className="w-full h-full"
            />
            <canvas
              ref={(el) => {
                paneCvRefs.current[slotIdx] = el;
              }}
              className="absolute inset-0 z-10 pointer-events-none"
              aria-hidden="true"
            />
          </div>
        </div>
      ))}

      {isClusterModalOpen && (
        <CandleClusterModal
          candle={candles.length ? candles[candles.length - 1] : null}
          sym={sym}
          tf={tf}
          numLevels={settings.candleClusterLevels || 10}
          onUpdateNumLevels={(lvls) => onUpdateSettings({ candleClusterLevels: lvls })}
          isOpen={isClusterModalOpen}
          onClose={() => setIsClusterModalOpen(false)}
          theme={theme}
        />
      )}
    </section>
  );
}));
