import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as LWC from 'lightweight-charts';
import {
  Link2,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Unlink2,
} from 'lucide-react';
import { Candle, ChartLayoutMode, ForexCalendarEvent, MultiChartSlot, SymbolSource } from '../types';
import { fetchFastestBinanceKlines, loadKlines } from '../services/marketApi';
import {
  applyFastCandleDelta,
  binanceTfToMs,
  MiniTickerEntry,
  subscribeFastBinanceCandles,
  subscribeMiniTickers,
} from '../services/binanceWs';
import { ASSETS, NORMAL_TFS, TFS, YF_NAMES, assetOf } from '../services/symbols';
import { boll, heikin } from '../utils/indicators';
import { analyze } from '../utils/patterns';
import { ChartSettingsState } from './Toolbar';
import { clamp, fmtT, fp, INDIA_TZ, MON, pad2, timeParts } from '../utils/format';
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
import {
  computeNetSymbolPosition,
  formatNetPositionLineParts,
  matchesChartSymbol,
} from '../utils/quickTrade';
import { useAppData } from '../contexts/AppDataContext';
import { drawGlobalSessionXAxis } from '../utils/marketSessions';
import { filterRelevantHighEvents, useMacroCalendarEvents } from '../services/macroCalendar';
import { drawMacroEventOverlay } from '../utils/macroEventOverlay';
import { computeChartKeyLevels, drawKeyLevelsOverlay, keyLevelsToAxisBadges } from '../utils/keyLevelsOverlay';
import { computeCandleCluster, drawCandleClusterOverlay } from '../utils/candleCluster';

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface MultiChartGridHandle {
  fitAll: () => void;
  resetView: () => void;
  toggleFullscreen: () => void;
}

interface MultiChartGridProps {
  layoutMode: Exclude<ChartLayoutMode, '1x1'>;
  slots: MultiChartSlot[];
  activeSym: string;
  activeSrc: SymbolSource;
  activeTf: string;
  activeDataSource: 'spot' | 'fut';
  theme: 'slate' | 'paper';
  settings: ChartSettingsState;
  onUpdateSlots: (next: MultiChartSlot[]) => void;
  onPromoteSlot: (slot: MultiChartSlot) => void;
  onExitMultiChart: () => void;
  onFullscreenChange?: (fs: boolean) => void;
  onToast: (msg: string) => void;
  toolbarNode?: React.ReactNode;
}

interface SyncCrosshairPayload {
  sourceId: string;
  timeSec: number | null;
}

interface SyncRangePayload {
  sourceId: string;
  from: number;
  to: number;
}

interface PaneControls {
  fitAll: () => void;
  resetView: () => void;
  applySyncedRange: (from: number, to: number) => void;
  applySyncedCrosshair: (timeSec: number | null) => void;
}

const QUICK_TICKER_OPTIONS: { sym: string; src: SymbolSource; label: string; group: string }[] = [
  { sym: 'BTCUSDT', src: 'bn', label: 'BTC / USDT', group: 'Crypto' },
  { sym: 'ETHUSDT', src: 'bn', label: 'ETH / USDT', group: 'Crypto' },
  { sym: 'SOLUSDT', src: 'bn', label: 'SOL / USDT', group: 'Crypto' },
  { sym: 'BNBUSDT', src: 'bn', label: 'BNB / USDT', group: 'Crypto' },
  { sym: 'XRPUSDT', src: 'bn', label: 'XRP / USDT', group: 'Crypto' },
  { sym: 'DOGEUSDT', src: 'bn', label: 'DOGE / USDT', group: 'Crypto' },
  { sym: 'LINKUSDT', src: 'bn', label: 'LINK / USDT', group: 'Crypto' },
  { sym: 'AVAXUSDT', src: 'bn', label: 'AVAX / USDT', group: 'Crypto' },
  { sym: 'XAUTUSDT', src: 'bn', label: 'XAUT / USDT (Gold)', group: 'Crypto' },
  { sym: '^NSEI', src: 'yf', label: 'NIFTY 50', group: 'Indices' },
  { sym: '^NSEBANK', src: 'yf', label: 'NIFTY BANK', group: 'Indices' },
  { sym: '^GSPC', src: 'yf', label: 'S&P 500', group: 'Indices' },
  { sym: '^NDX', src: 'yf', label: 'NASDAQ 100', group: 'Indices' },
  { sym: '^DJI', src: 'yf', label: 'Dow Jones 30', group: 'Indices' },
  { sym: '^N225', src: 'yf', label: 'Nikkei 225', group: 'Indices' },
  { sym: '^GDAXI', src: 'yf', label: 'DAX 40', group: 'Indices' },
  { sym: '^VIX', src: 'yf', label: 'CBOE VIX', group: 'Indices' },
  { sym: 'GC=F', src: 'yf', label: 'Gold Futures', group: 'Commodities & FX' },
  { sym: 'SI=F', src: 'yf', label: 'Silver Futures', group: 'Commodities & FX' },
  { sym: 'CL=F', src: 'yf', label: 'WTI Crude', group: 'Commodities & FX' },
  { sym: 'DX-Y.NYB', src: 'yf', label: 'US Dollar Index (DXY)', group: 'Commodities & FX' },
  { sym: 'USDINR=X', src: 'yf', label: 'USD / INR', group: 'Commodities & FX' },
  { sym: 'AAPL', src: 'yf', label: 'Apple (AAPL)', group: 'Equities' },
  { sym: 'NVDA', src: 'yf', label: 'NVIDIA (NVDA)', group: 'Equities' },
  { sym: 'MSFT', src: 'yf', label: 'Microsoft (MSFT)', group: 'Equities' },
  { sym: 'TSLA', src: 'yf', label: 'Tesla (TSLA)', group: 'Equities' },
  { sym: 'RELIANCE.NS', src: 'yf', label: 'Reliance Industries', group: 'Equities' },
  { sym: 'TCS.NS', src: 'yf', label: 'TCS India', group: 'Equities' },
  { sym: 'HDFCBANK.NS', src: 'yf', label: 'HDFC Bank', group: 'Equities' },
  { sym: 'INFY.NS', src: 'yf', label: 'Infosys', group: 'Equities' },
];

function getCssColors(theme: 'slate' | 'paper') {
  const isDark = theme === 'slate';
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
    e1: v('--ema1') || (isDark ? '#fbbf24' : '#f59e0b'),
    e2: v('--ema2') || (isDark ? '#3b82f6' : '#2563eb'),
    bb: v('--bb') || (isDark ? '#94a3b8' : '#64748b'),
    tx: v('--text') || (isDark ? '#f1f5f9' : '#0f172a'),
  };
}

function lwTick(t: number, type: number, zone: string = INDIA_TZ): string {
  const d = timeParts(t * 1000, zone);
  if (type === 0) return String(d.year);
  if (type === 1) return MON[d.month - 1] || '';
  if (type === 2) return `${pad2(d.day)} ${MON[d.month - 1] || ''}`;
  return `${pad2(d.hour)}:${pad2(d.minute)}`;
}

function slotDisplayName(slot: MultiChartSlot): string {
  if (slot.src === 'bn') return assetOf(slot.sym).n || slot.sym;
  const yfKey = slot.src === 'nse' && !slot.sym.endsWith('.NS') ? `${slot.sym}.NS` : slot.sym;
  return YF_NAMES[yfKey]?.[0] || YF_NAMES[slot.sym]?.[0] || slot.sym;
}

function normalizeSlotForFeed(slot: MultiChartSlot): { feedSym: string; market: 'spot' | 'fut' | 'yf'; tf: string } {
  if (slot.src === 'bn') {
    const tf = TFS.includes(slot.tf as (typeof TFS)[number]) ? slot.tf : '1h';
    return { feedSym: slot.sym, market: slot.dataSource, tf };
  }
  const feedSym =
    slot.src === 'nse' && !slot.sym.endsWith('.NS') && !slot.sym.startsWith('^')
      ? `${slot.sym.replace(/\.NS$/i, '').toUpperCase()}.NS`
      : slot.sym;
  const tf = NORMAL_TFS.includes(slot.tf as (typeof NORMAL_TFS)[number]) ? slot.tf : '1d';
  return { feedSym, market: 'yf', tf };
}

function findNearestIdx(sortedTimes: number[], targetSec: number): number {
  const n = sortedTimes.length;
  if (!n) return -1;
  if (targetSec <= sortedTimes[0]) return 0;
  if (targetSec >= sortedTimes[n - 1]) return n - 1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sortedTimes[mid] <= targetSec) lo = mid;
    else hi = mid - 1;
  }
  if (lo + 1 < n && Math.abs(sortedTimes[lo + 1] - targetSec) < Math.abs(sortedTimes[lo] - targetSec)) {
    return lo + 1;
  }
  return lo;
}

interface MultiChartPaneProps {
  slot: MultiChartSlot;
  index: number;
  heightPx: number;
  theme: 'slate' | 'paper';
  settings: ChartSettingsState;
  macroEvents: ForexCalendarEvent[];
  syncCrosshair: boolean;
  syncRange: boolean;
  registerControls: (id: string, controls: PaneControls | null) => void;
  onBroadcastCrosshair: (payload: SyncCrosshairPayload) => void;
  onBroadcastRange: (payload: SyncRangePayload) => void;
  onUpdateSlot: (id: string, patch: Partial<MultiChartSlot>) => void;
  onPromote: (slot: MultiChartSlot) => void;
}

const MultiChartPane: React.FC<MultiChartPaneProps> = ({
  slot,
  index,
  heightPx,
  theme,
  settings,
  macroEvents,
  syncCrosshair,
  syncRange,
  registerControls,
  onBroadcastCrosshair,
  onBroadcastRange,
  onUpdateSlot,
  onPromote,
}) => {
  const { simTrades, holdings } = useAppData();
  const simTradesRef = useRef(simTrades);
  simTradesRef.current = simTrades;
  const holdingsRef = useRef(holdings);
  holdingsRef.current = holdings;
  const hostRef = useRef<HTMLDivElement>(null);
  const bgCvRef = useRef<HTMLCanvasElement>(null);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<any>(null);
  const mainSeriesRef = useRef<any>(null);
  const volSeriesRef = useRef<any>(null);
  const mainTypeRef = useRef<string | null>(null);
  const overlaySeriesRef = useRef<Record<string, any>>({});
  const candlesRef = useRef<Candle[]>([]);
  const barTimesRef = useRef<number[]>([]);
  const syncingRangeRef = useRef(false);
  const suppressRangeUntilRef = useRef(0);
  const isHoveredRef = useRef(false);
  const pointerYRef = useRef<number | null>(null);
  const axisRafRef = useRef(0);
  const relevantMacroEvents = useMemo(
    () => filterRelevantHighEvents(macroEvents, slot.sym, slot.src),
    [macroEvents, slot.sym, slot.src]
  );
  const macroEventsRef = useRef<ForexCalendarEvent[]>(relevantMacroEvents);
  macroEventsRef.current = relevantMacroEvents;
  const paintAxisFnRef = useRef<() => void>(() => {});
  const bnTickerRef = useRef<MiniTickerEntry | null>(null);
  const dailyCandlesRef = useRef<{ key: string; bars: Candle[] }>({ key: '', bars: [] });
  const htfCandlesRef = useRef<{ key: string; tf: string; bars: Candle[] }>({
    key: '',
    tf: '',
    bars: [],
  });
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const prevYScaleRef = useRef<{ span?: number; mode?: string }>({
    span: settings.yAxisSpan,
    mode: settings.yAxisMode,
  });
  const slotRef = useRef(slot);
  slotRef.current = slot;

  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [liveState, setLiveState] = useState<'live' | 'connecting' | 'error'>('connecting');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [editingTicker, setEditingTicker] = useState(false);
  const [tickerDraft, setTickerDraft] = useState(slot.sym);
  const [reloadTick, setReloadTick] = useState(0);

  const feedCfg = useMemo(() => normalizeSlotForFeed(slot), [slot]);
  const feedCfgRef = useRef(feedCfg);
  feedCfgRef.current = feedCfg;
  const availTfs = feedCfg.market === 'yf' ? NORMAL_TFS : TFS;

  useEffect(() => {
    setTickerDraft(slot.sym);
  }, [slot.sym]);

  const lastFastDeltaAtRef = useRef(0);

  // Load candles + combined fast Binance WS / Yahoo polling
  useEffect(() => {
    let alive = true;
    let stopWs: (() => void) | null = null;
    let yfTimer: ReturnType<typeof setInterval> | null = null;
    const tfMs = binanceTfToMs(feedCfg.tf);
    lastFastDeltaAtRef.current = 0;

    const load = async () => {
      setLoading(true);
      setError('');
      setLiveState('connecting');
      try {
        if (feedCfg.market === 'yf') {
          const data = await loadKlines(feedCfg.feedSym, feedCfg.tf, 320, 'yf');
          if (!alive) return;
          setCandles(data);
          setLoading(false);
          setLiveState('live');
          yfTimer = setInterval(async () => {
            if (document.hidden || !alive) return;
            try {
              const fresh = await loadKlines(feedCfg.feedSym, feedCfg.tf, 320, 'yf');
              if (alive && fresh.length) setCandles(fresh);
            } catch {
              // keep stale data quietly on transient background tick
            }
          }, 60000);
        } else {
          const picked = await fetchFastestBinanceKlines(feedCfg.feedSym, feedCfg.tf, 320);
          if (!alive) return;
          setCandles(picked.candles);
          setLoading(false);
          stopWs = subscribeFastBinanceCandles(
            {
              symbol: feedCfg.feedSym,
              tf: feedCfg.tf,
              market: picked.market,
              throttleMs: 100,
            },
            {
              onStatus: (st) => {
                if (alive) setLiveState(st);
              },
              onDelta: (delta) => {
                if (!alive) return;
                lastFastDeltaAtRef.current = Date.now();
                setCandles((prev) => applyFastCandleDelta(prev, delta, 320, tfMs));
              },
            }
          );
        }
      } catch (e: unknown) {
        if (!alive) return;
        setLoading(false);
        setError(e instanceof Error ? e.message : String(e));
        setLiveState('error');
      }
    };

    load();

    return () => {
      alive = false;
      if (yfTimer) clearInterval(yfTimer);
      stopWs?.();
    };
  }, [feedCfg.feedSym, feedCfg.market, feedCfg.tf, reloadTick]);

  // Fetch background daily candles for MultiChartGrid tile when Today Open / Week / Month / Prev levels are active
  useEffect(() => {
    if (settings.refLevelsHidden) return;
    const anyHtf = Boolean(settings.htfCandleLevelsOn || settings.prevHtfLevelsOn);
    const resolvedHtf = anyHtf
      ? resolveLargerCandleTf(feedCfg.tf, settings.htfCandleTf, slot.src)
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
    if (!needDaily || feedCfg.tf === '1d' || slot.src === 'nse') return;
    let alive = true;
    const key = `${feedCfg.feedSym}|${feedCfg.market}|${slot.src}`;
    const loadDaily = async () => {
      try {
        const bars = await loadKlines(
          feedCfg.feedSym,
          '1d',
          100,
          feedCfg.market === 'yf' ? 'yf' : feedCfg.market
        );
        if (!alive || !bars.length) return;
        dailyCandlesRef.current = { key, bars };
        paintAxisFnRef.current();
      } catch {
        // fallback uses pane active candles
      }
    };
    loadDaily();
    const timer = setInterval(() => {
      if (!document.hidden) loadDaily();
    }, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [
    feedCfg.feedSym,
    feedCfg.market,
    feedCfg.tf,
    slot.src,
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
  ]);

  // Fetch background larger timeframe candles for MultiChartGrid tile
  useEffect(() => {
    if (settings.refLevelsHidden || (!settings.htfCandleLevelsOn && !settings.prevHtfLevelsOn)) return;
    const resolved = resolveLargerCandleTf(feedCfg.tf, settings.htfCandleTf, slot.src);
    if (!resolved || resolved === feedCfg.tf || resolved === '1d' || resolved === '1M') return;
    if (slot.src === 'nse' && resolved !== '1wk') return;
    const fetchTf = resolved === '4h' && slot.src === 'yf' ? '1h' : resolved;
    const limit = resolved === '4h' && slot.src === 'yf' ? 40 : 12;
    let alive = true;
    const key = `${feedCfg.feedSym}|${feedCfg.market}|${slot.src}`;
    const loadHtf = async () => {
      try {
        const bars = await loadKlines(
          feedCfg.feedSym,
          fetchTf,
          limit,
          feedCfg.market === 'yf' ? 'yf' : feedCfg.market
        );
        if (!alive || !bars.length) return;
        htfCandlesRef.current = { key, tf: resolved, bars };
        paintAxisFnRef.current();
      } catch {
        // fallback uses pane active candles
      }
    };
    loadHtf();
    const timer = setInterval(() => {
      if (!document.hidden) loadHtf();
    }, 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [
    feedCfg.feedSym,
    feedCfg.market,
    feedCfg.tf,
    slot.src,
    settings.refLevelsHidden,
    settings.htfCandleLevelsOn,
    settings.prevHtfLevelsOn,
    settings.htfCandleTf,
  ]);

  // Keep 24h High/Low & backup last candle price live via Binance miniTicker WebSocket
  useEffect(() => {
    if (feedCfg.market === 'yf') {
      bnTickerRef.current = null;
      return;
    }
    const cleanSym = feedCfg.feedSym.trim().toUpperCase();
    const mkt = feedCfg.market;
    const tfMs = binanceTfToMs(feedCfg.tf);
    return subscribeMiniTickers((snap) => {
      const next = snap.get(cleanSym, mkt) || snap.get(cleanSym, mkt === 'spot' ? 'fut' : 'spot') || null;
      const prev = bnTickerRef.current;
      const changed =
        (!prev && next) ||
        (prev && !next) ||
        (prev &&
          next &&
          (prev.high24h !== next.high24h ||
            prev.low24h !== next.low24h ||
            prev.open24h !== next.open24h));
      bnTickerRef.current = next;
      if (next && Number.isFinite(next.price) && next.price > 0) {
        const tsNow = Date.now();
        if (tsNow - lastFastDeltaAtRef.current >= 400 && candlesRef.current.length > 0) {
          setCandles((prevCandles) => {
            if (!prevCandles.length) return prevCandles;
            return applyFastCandleDelta(
              prevCandles,
              { kline: null, tradePrice: next.price, tradeTime: next.eventTime || tsNow },
              320,
              tfMs
            );
          });
        }
      }
      if (changed) {
        if (axisRafRef.current) cancelAnimationFrame(axisRafRef.current);
        axisRafRef.current = requestAnimationFrame(() => {
          axisRafRef.current = 0;
          paintAxisFnRef.current();
        });
      }
    });
  }, [feedCfg.feedSym, feedCfg.market, feedCfg.tf]);

  // Create LightweightChart instance once
  useEffect(() => {
    const host = hostRef.current;
    if (!host || chartRef.current) return;
    const C = getCssColors(theme);
    const chart = LWC.createChart(host, {
      autoSize: true,
      layout: {
        background: { type: LWC.ColorType.Solid, color: 'rgba(0, 0, 0, 0)' },
        textColor: C.mute,
        fontFamily: '"JetBrains Mono", ui-monospace, monospace',
        fontSize: 10.5,
      },
      grid: {
        vertLines: { color: C.grid },
        horzLines: { color: C.grid, visible: settingsRef.current.yAxisGridOn === false },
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
          settingsRef.current.yAxisMode === 'log'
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
          lwTick(t, type, settings.chartTz || INDIA_TZ)) as any,
      },
      localization: { timeFormatter: (t: number) => fmtT(t * 1000, settings.chartTz || INDIA_TZ) },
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
    chartRef.current = chart;

    const paintAxis = () => {
      axisRafRef.current = 0;
      const cv = cvRef.current;
      const bgCv = bgCvRef.current;
      const main = mainSeriesRef.current;
      const list = candlesRef.current;
      if (!cv || !cv.parentElement || !main || !list.length) {
        if (bgCv && bgCv.width > 0 && bgCv.height > 0) {
          const bctx = bgCv.getContext('2d');
          bctx?.clearRect(0, 0, bgCv.width, bgCv.height);
        }
        return;
      }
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
      const padB = chart.timeScale().height() || 24;
      const plotH = Math.max(20, H - padB);
      const last = list[list.length - 1];
      const colors = getCssColors(themeRef.current);
      const curSlot = slotRef.current;
      const curFeed = feedCfgRef.current;
      const stNow = settingsRef.current;
      const refVisible = !stNow.refLevelsHidden;
      const showPctAndBias = stNow.refPctAndBiasOn !== false;
      const showMidAndBody = stNow.refMidZoneOn !== false;
      const showOffscreenBadges = stNow.refOffscreenBadgesOn !== false;

      const tileFeedKey = `${curFeed.feedSym}|${curFeed.market}|${curSlot.src}`;
      const dailyBarsForRef =
        curFeed.tf === '1d'
          ? list
          : dailyCandlesRef.current.key === tileFeedKey
            ? dailyCandlesRef.current.bars
            : undefined;

      const lv =
        refVisible && stNow.dayLevelsOn !== false
          ? computeDayReferenceLevels({
              candles: list,
              sym: curFeed.feedSym,
              src: curSlot.src,
              tf: curFeed.tf,
              bnTicker: bnTickerRef.current,
            })
          : null;
      const todayOpenRange =
        refVisible && stNow.todayOpenLevelsOn
          ? computeTodayOpenRange({
              candles: list,
              dailyCandles: dailyBarsForRef,
              sym: curFeed.feedSym,
              src: curSlot.src,
              tf: curFeed.tf,
            })
          : null;
      const weekLv =
        refVisible && stNow.weekLevelsOn
          ? computePeriodHighLow({
              candles: list,
              dailyCandles: dailyBarsForRef,
              src: curSlot.src,
              period: 'week',
            })
          : null;
      const monthLv =
        refVisible && stNow.monthLevelsOn
          ? computePeriodHighLow({
              candles: list,
              dailyCandles: dailyBarsForRef,
              src: curSlot.src,
              period: 'month',
            })
          : null;
      const prevDayLv =
        refVisible && stNow.prevDayLevelsOn
          ? computePreviousDayLevels({
              candles: list,
              dailyCandles: dailyBarsForRef,
              src: curSlot.src,
            })
          : null;
      const prevWeekLv =
        refVisible && stNow.prevWeekLevelsOn
          ? computePreviousPeriodHighLow({
              candles: list,
              dailyCandles: dailyBarsForRef,
              src: curSlot.src,
              period: 'week',
            })
          : null;
      const prevMonthLv =
        refVisible && stNow.prevMonthLevelsOn
          ? computePreviousPeriodHighLow({
              candles: list,
              dailyCandles: dailyBarsForRef,
              src: curSlot.src,
              period: 'month',
            })
          : null;
      const needAnyHtf = refVisible && (stNow.htfCandleLevelsOn || stNow.prevHtfLevelsOn);
      const resolvedHtf = needAnyHtf
        ? resolveLargerCandleTf(curFeed.tf, stNow.htfCandleTf, curSlot.src)
        : '';
      const htfBarsForRef =
        needAnyHtf && resolvedHtf
          ? resolvedHtf === curFeed.tf
            ? list
            : htfCandlesRef.current.key === tileFeedKey && htfCandlesRef.current.tf === resolvedHtf
              ? htfCandlesRef.current.bars
              : undefined
          : undefined;
      const htfLv =
        refVisible && stNow.htfCandleLevelsOn && resolvedHtf
          ? computeLargerTfCandleLevels({
              candles: list,
              htfCandles: htfBarsForRef,
              dailyCandles: dailyBarsForRef,
              resolvedTf: resolvedHtf,
              src: curSlot.src,
            })
          : null;
      const prevHtfLv =
        refVisible && stNow.prevHtfLevelsOn && resolvedHtf
          ? computePreviousLargerTfCandleLevels({
              candles: list,
              htfCandles: htfBarsForRef,
              dailyCandles: dailyBarsForRef,
              resolvedTf: resolvedHtf,
              src: curSlot.src,
            })
          : null;

      const isDarkPane = themeRef.current === 'slate';
      const levelInkCol = isDarkPane ? '#e2e8f0' : '#000000';
      const dayStartCol = isDarkPane ? '#f59e0b' : '#b45309';
      const todayOpenDynamicCol =
        todayOpenRange && showPctAndBias
          ? last.c >= todayOpenRange.open
            ? isDarkPane
              ? '#34d399'
              : '#059669'
            : isDarkPane
              ? '#fb7185'
              : '#e11d48'
          : dayStartCol;
      const todayHLCol = isDarkPane ? '#38bdf8' : '#0369a1';
      const weekCol = isDarkPane ? '#818cf8' : '#4338ca';
      const monthCol = isDarkPane ? '#c084fc' : '#7e22ce';
      const htfCol = isDarkPane ? '#34d399' : '#047857';
      const prevDayCol = isDarkPane ? '#fb923c' : '#c2410c';
      const prevWeekCol = isDarkPane ? '#a78bfa' : '#5b21b6';
      const prevMonthCol = isDarkPane ? '#e879f9' : '#a21caf';
      const prevHtfCol = isDarkPane ? '#2dd4bf' : '#0f766e';
      const lines: {
        price: number;
        color: string;
        label: string;
        shortTag: string;
        anchorX: number;
        dash: number[];
      }[] = [];

      if (stNow.dayLevelsOn !== false && lv) {
        lines.push(
          {
            price: lv.high24h,
            color: levelInkCol,
            label: formatRefLabel('', lv.high24h, last.c, showPctAndBias, true),
            shortTag: `${lv.label24h}H`,
            anchorX: -1,
            dash: [4, 3],
          },
          {
            price: lv.low24h,
            color: levelInkCol,
            label: formatRefLabel('', lv.low24h, last.c, showPctAndBias, true),
            shortTag: `${lv.label24h}L`,
            anchorX: -1,
            dash: [4, 3],
          }
        );
      }
      if (todayOpenRange) {
        lines.push(
          {
            price: todayOpenRange.open,
            color: todayOpenDynamicCol,
            label: formatRefLabel('TO', todayOpenRange.open, last.c, showPctAndBias, true),
            shortTag: 'TO',
            anchorX: -1,
            dash: [3, 3],
          },
          {
            price: todayOpenRange.high,
            color: todayHLCol,
            label: formatRefLabel('DH', todayOpenRange.high, last.c, showPctAndBias, true),
            shortTag: 'DH',
            anchorX: -1,
            dash: [5, 3],
          },
          {
            price: todayOpenRange.low,
            color: todayHLCol,
            label: formatRefLabel('DL', todayOpenRange.low, last.c, showPctAndBias, true),
            shortTag: 'DL',
            anchorX: -1,
            dash: [5, 3],
          }
        );
      }
      if (weekLv) {
        lines.push(
          {
            price: weekLv.high,
            color: weekCol,
            label: formatRefLabel('WH', weekLv.high, last.c, showPctAndBias, true),
            shortTag: 'WH',
            anchorX: -1,
            dash: [6, 3],
          },
          {
            price: weekLv.low,
            color: weekCol,
            label: formatRefLabel('WL', weekLv.low, last.c, showPctAndBias, true),
            shortTag: 'WL',
            anchorX: -1,
            dash: [6, 3],
          }
        );
      }
      if (monthLv) {
        lines.push(
          {
            price: monthLv.high,
            color: monthCol,
            label: formatRefLabel('MH', monthLv.high, last.c, showPctAndBias, true),
            shortTag: 'MH',
            anchorX: -1,
            dash: [8, 4],
          },
          {
            price: monthLv.low,
            color: monthCol,
            label: formatRefLabel('ML', monthLv.low, last.c, showPctAndBias, true),
            shortTag: 'ML',
            anchorX: -1,
            dash: [8, 4],
          }
        );
      }
      if (htfLv) {
        lines.push(
          {
            price: htfLv.high,
            color: htfCol,
            label: formatRefLabel(`${htfLv.label}H`, htfLv.high, last.c, showPctAndBias, true),
            shortTag: `${htfLv.label}H`,
            anchorX: -1,
            dash: [4, 2],
          },
          {
            price: htfLv.low,
            color: htfCol,
            label: formatRefLabel(`${htfLv.label}L`, htfLv.low, last.c, showPctAndBias, true),
            shortTag: `${htfLv.label}L`,
            anchorX: -1,
            dash: [4, 2],
          }
        );
      }
      if (prevDayLv) {
        lines.push(
          {
            price: prevDayLv.high,
            color: prevDayCol,
            label: formatRefLabel('PDH', prevDayLv.high, last.c, showPctAndBias, true),
            shortTag: 'PDH',
            anchorX: -1,
            dash: [3, 4],
          },
          {
            price: prevDayLv.low,
            color: prevDayCol,
            label: formatRefLabel('PDL', prevDayLv.low, last.c, showPctAndBias, true),
            shortTag: 'PDL',
            anchorX: -1,
            dash: [3, 4],
          }
        );
      }
      if (prevWeekLv) {
        lines.push(
          {
            price: prevWeekLv.high,
            color: prevWeekCol,
            label: formatRefLabel('PWH', prevWeekLv.high, last.c, showPctAndBias, true),
            shortTag: 'PWH',
            anchorX: -1,
            dash: [5, 4],
          },
          {
            price: prevWeekLv.low,
            color: prevWeekCol,
            label: formatRefLabel('PWL', prevWeekLv.low, last.c, showPctAndBias, true),
            shortTag: 'PWL',
            anchorX: -1,
            dash: [5, 4],
          }
        );
      }
      if (prevMonthLv) {
        lines.push(
          {
            price: prevMonthLv.high,
            color: prevMonthCol,
            label: formatRefLabel('PMH', prevMonthLv.high, last.c, showPctAndBias, true),
            shortTag: 'PMH',
            anchorX: -1,
            dash: [7, 4],
          },
          {
            price: prevMonthLv.low,
            color: prevMonthCol,
            label: formatRefLabel('PML', prevMonthLv.low, last.c, showPctAndBias, true),
            shortTag: 'PML',
            anchorX: -1,
            dash: [7, 4],
          }
        );
      }
      if (prevHtfLv) {
        lines.push(
          {
            price: prevHtfLv.high,
            color: prevHtfCol,
            label: formatRefLabel(`${prevHtfLv.label}H`, prevHtfLv.high, last.c, showPctAndBias, true),
            shortTag: `${prevHtfLv.label}H`,
            anchorX: -1,
            dash: [2, 3],
          },
          {
            price: prevHtfLv.low,
            color: prevHtfCol,
            label: formatRefLabel(`${prevHtfLv.label}L`, prevHtfLv.low, last.c, showPctAndBias, true),
            shortTag: `${prevHtfLv.label}L`,
            anchorX: -1,
            dash: [2, 3],
          }
        );
      }

      const dayAxisBadges: AxisLevelBadge[] = lines.map((dl) => ({
        price: dl.price,
        color: dl.color,
        tag: dl.shortTag,
        label: `${dl.shortTag} ${fp(dl.price)}`,
      }));

      const keyLvls =
        settingsRef.current.keyLevelsOn !== false
          ? computeChartKeyLevels({ candles: list })
          : [];
      const keyAxisBadges = keyLvls.length
        ? keyLevelsToAxisBadges(
            keyLvls,
            themeRef.current,
            colors.up,
            colors.down
          )
        : [];
      const allAxisBadges: AxisLevelBadge[] = [...dayAxisBadges, ...keyAxisBadges];

      const safeFixedStep = resolveSafeAxisStep(stNow.yAxisStep, last.c);
      const axisLayout = measureInsideLeftAxis({
        ctx: g,
        plotHeight: plotH,
        series: main,
        currentPrice: last.c,
        hoverPrice:
          pointerYRef.current != null && pointerYRef.current >= 0 && pointerYRef.current <= plotH
            ? main.coordinateToPrice(pointerYRef.current)
            : null,
        formatPrice: fp,
        levelBadges: allAxisBadges,
        badgePrices: allAxisBadges.map((b) => b.price),
        maxTicks: 5,
        fixedStep: safeFixedStep,
      });

      if (stNow.yAxisGridOn !== false) {
        const bgCtx = bgG || g;
        bgCtx.save();
        bgCtx.beginPath();
        bgCtx.rect(0, 0, W, plotH);
        bgCtx.clip();
        drawLeftAxisGridLines({
          ctx: bgCtx,
          plotLeftX: 0,
          plotRightX: W,
          plotHeight: plotH,
          ticks: axisLayout.ticks,
          series: main,
          gridColor: colors.grid,
        });
        bgCtx.restore();
      }

      const placedBoxes: { y0: number; y1: number }[] = [];
      let chg24hTileBox: CanvasRectBox | null = null;
      if (
        refVisible &&
        (lv ||
          todayOpenRange ||
          weekLv ||
          monthLv ||
          htfLv ||
          prevDayLv ||
          prevWeekLv ||
          prevMonthLv ||
          prevHtfLv)
      ) {
        const ts = chart.timeScale();
        const isIntraday =
          curFeed.tf !== '1d' &&
          curFeed.tf !== '1wk' &&
          curFeed.tf !== '1w' &&
          curFeed.tf !== '1M';
        let dayStartX = -1;

        if (showMidAndBody) {
          if (htfLv && Number.isFinite(htfLv.open) && Number.isFinite(last.c)) {
            const yO = main.priceToCoordinate(htfLv.open);
            const yC = main.priceToCoordinate(last.c);
            if (yO != null && yC != null && Number.isFinite(yO) && Number.isFinite(yC)) {
              const tY = Math.max(0, Math.min(yO, yC));
              const bY = Math.min(plotH, Math.max(yO, yC));
              if (bY > tY + 1) {
                g.save();
                g.fillStyle = last.c >= htfLv.open ? colors.up : colors.down;
                g.globalAlpha = isDarkPane ? 0.065 : 0.055;
                g.fillRect(0, tY, W, bY - tY);
                g.restore();
              }
            }
          }
          const mids: { price: number; tag: string; color: string }[] = [];
          if (htfLv) mids.push({ price: (htfLv.high + htfLv.low) / 2, tag: `${htfLv.label} 50%`, color: htfCol });
          if (weekLv) mids.push({ price: (weekLv.high + weekLv.low) / 2, tag: 'WK 50%', color: weekCol });
          if (monthLv) mids.push({ price: (monthLv.high + monthLv.low) / 2, tag: 'MO 50%', color: monthCol });
          if (todayOpenRange) mids.push({ price: (todayOpenRange.high + todayOpenRange.low) / 2, tag: 'DAY 50%', color: todayHLCol });
          else if (lv && !htfLv && !weekLv && !monthLv) {
            mids.push({ price: (lv.high24h + lv.low24h) / 2, tag: `${lv.label24h} 50%`, color: levelInkCol });
          }
          for (const m of mids) {
            const ym = main.priceToCoordinate(m.price);
            if (ym == null || !Number.isFinite(ym) || ym < 3 || ym > plotH - 3) continue;
            const yL = Math.round(ym) + 0.5;
            g.save();
            g.strokeStyle = m.color;
            g.globalAlpha = 0.42;
            g.lineWidth = 1;
            g.setLineDash([2, 4]);
            g.beginPath();
            g.moveTo(0, yL);
            g.lineTo(W, yL);
            g.stroke();
            g.setLineDash([]);
            g.font = '700 8.5px "JetBrains Mono", monospace';
            g.fillStyle = m.color;
            g.textAlign = 'right';
            g.textBaseline = 'bottom';
            g.globalAlpha = 0.78;
            g.fillText(m.tag, W - 4, yL - 1);
            g.restore();
          }
        }

        if (todayOpenRange && isIntraday && todayOpenRange.startIdx >= 0) {
          const vx = ts.logicalToCoordinate(todayOpenRange.startIdx as any);
          if (vx != null && vx >= 0 && vx <= W) {
            dayStartX = vx;
            const toLine = lines.find((r) => r.shortTag === 'TO');
            if (toLine) toLine.anchorX = vx;
            const xLine = Math.round(vx) + 0.5;
            g.save();
            g.strokeStyle = todayOpenDynamicCol;
            g.globalAlpha = 0.5;
            g.lineWidth = 1;
            g.setLineDash([2, 4]);
            g.beginPath();
            g.moveTo(xLine, 0);
            g.lineTo(xLine, plotH);
            g.stroke();
            g.restore();
          }
        }

        const offAbove: { shortTag: string; price: number; color: string }[] = [];
        const offBelow: { shortTag: string; price: number; color: string }[] = [];

        g.font = '800 9.5px "JetBrains Mono", monospace';
        for (const dl of lines) {
          const yCoord = main.priceToCoordinate(dl.price);
          const yValid = yCoord != null && Number.isFinite(yCoord);
          if (!yValid || yCoord < 2 || yCoord > plotH - 2) {
            if (showOffscreenBadges) {
              const isAbove = yValid ? yCoord < 2 : dl.price >= last.c;
              if (isAbove) offAbove.push({ shortTag: dl.shortTag, price: dl.price, color: dl.color });
              else offBelow.push({ shortTag: dl.shortTag, price: dl.price, color: dl.color });
            }
            continue;
          }
          const yRaw = yCoord;
          const yLine = Math.round(yRaw) + 0.5;
          g.save();
          g.globalAlpha = 0.95;
          g.strokeStyle = dl.color;
          g.lineWidth = 1.6;
          g.setLineDash(dl.dash);
          g.beginPath();
          g.moveTo(Math.round(axisLayout.axisWidth + 2) + 0.5, yLine);
          g.lineTo(W, yLine);
          g.stroke();
          g.setLineDash([]);

          if (dl.anchorX >= 0 && dl.anchorX <= W) {
            g.globalAlpha = 1;
            g.fillStyle = dl.color;
            g.beginPath();
            g.arc(dl.anchorX, yLine, 2.7, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        }

        if (lv && lv.chg24hPct != null && Number.isFinite(lv.chg24hPct)) {
          const yCur = main.priceToCoordinate(last.c);
          if (yCur != null && Number.isFinite(yCur) && yCur >= 2 && yCur <= plotH - 2) {
            const chgTxt = `${lv.chg24hPct > 0 ? '+' : ''}${lv.chg24hPct.toFixed(2)}%`;
            const chgCol = lv.chg24hPct >= 0 ? colors.up : colors.down;
            g.save();
            g.font = '700 9.5px "JetBrains Mono", monospace';
            const tw = Math.ceil(g.measureText(chgTxt).width + 8);
            const bh = 14;
            const bx = Math.min(axisLayout.axisWidth + 2, Math.max(4, W - tw - 4));
            let by = clamp(yCur - bh / 2, 2, Math.max(2, plotH - bh - 2));
            for (let stepTry = 0; stepTry < 4; stepTry++) {
              const hit = placedBoxes.some((b) => !(by + bh + 2 < b.y0 || by - 2 > b.y1));
              if (!hit) break;
              by = clamp(
                by + bh + 2 <= plotH - bh - 2 ? by + bh + 2 : by - (bh + 2),
                2,
                Math.max(2, plotH - bh - 2)
              );
            }
            placedBoxes.push({ y0: by, y1: by + bh });
            chg24hTileBox = { x0: bx, y0: by, x1: bx + tw, y1: by + bh };
            g.fillStyle = chgCol;
            g.fillRect(bx, by, tw, bh);
            g.fillStyle = '#ffffff';
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText(chgTxt, bx + tw / 2, by + bh / 2 + 0.5);
            g.restore();
          }
        }

        if (showOffscreenBadges && (offAbove.length > 0 || offBelow.length > 0)) {
          const drawTileEdge = (
            items: { shortTag: string; price: number; color: string }[],
            arrow: '▲' | '▼',
            yPos: number
          ) => {
            if (!items.length) return;
            const sorted = [...items]
              .sort((a, b) => Math.abs(a.price - last.c) - Math.abs(b.price - last.c))
              .slice(0, 4);
            g.save();
            g.font = '700 8.5px "JetBrains Mono", monospace';
            let curX = axisLayout.axisWidth + 3;
            const maxX = W - 4;
            const bh = 13;
            for (const item of sorted) {
              const txt = formatOffscreenRefBadge(
                item.shortTag,
                item.price,
                last.c,
                showPctAndBias,
                arrow
              );
              const tw = Math.ceil(g.measureText(txt).width + 7);
              if (curX + tw > maxX) break;
              g.fillStyle = colors.bg;
              g.globalAlpha = 0.94;
              g.fillRect(curX, yPos, tw, bh);
              g.strokeStyle = item.color;
              g.lineWidth = 1;
              g.strokeRect(curX + 0.5, yPos + 0.5, tw - 1, bh - 1);
              g.fillStyle = item.color;
              g.textAlign = 'center';
              g.textBaseline = 'middle';
              g.fillText(txt, curX + tw / 2, yPos + bh / 2 + 0.5);
              curX += tw + 3;
            }
            g.restore();
          };
          drawTileEdge(offAbove, '▲', 3);
          drawTileEdge(offBelow, '▼', Math.max(3, plotH - 16));
        }
      }

      if (keyLvls.length) {
        drawKeyLevelsOverlay({
          ctx: g,
          levels: keyLvls,
          yOfPrice: (price: number) => {
            const y = main.priceToCoordinate(price);
            return y == null ? -9999 : y;
          },
          plotLeftX: axisLayout.axisWidth + 2,
          plotRightX: W,
          plotTopY: 0,
          plotHeight: plotH,
          theme: themeRef.current,
          bgColor: colors.bg,
          upColor: colors.up,
          downColor: colors.down,
          compact: true,
          avoidBoxes: placedBoxes,
          drawBadges: false,
        });
      }

      if (settingsRef.current.candleClusterOn !== false && list.length > 0 && W >= 320) {
        const curBar = list[list.length - 1];
        const clusterData = computeCandleCluster(curBar, settingsRef.current.candleClusterLevels || 10);
        const ts = chart.timeScale();
        const lr = ts.getVisibleLogicalRange();
        const i0 = lr ? Math.max(0, Math.floor(lr.from)) : Math.max(0, list.length - 60);
        const i1 = lr ? Math.min(list.length - 1, Math.ceil(lr.to)) : list.length - 1;
        const curX = ts.logicalToCoordinate((list.length - 1) as any) ?? -9999;
        const slot = lr ? ts.width() / Math.max(1, lr.to - lr.from + 1) : ts.width() / Math.max(1, list.length);
        drawCandleClusterOverlay({
          ctx: g,
          candle: curBar,
          clusterData,
          xOfCurrent: curX,
          yOfPrice: (price: number) => {
            const y = main.priceToCoordinate(price);
            return y == null ? -9999 : y;
          },
          slotWidth: slot,
          plotLeftX: axisLayout.axisWidth + 2,
          plotRightX: W,
          plotTopY: 0,
          plotHeight: plotH,
          theme: themeRef.current,
          upColor: colors.up,
          downColor: colors.down,
          bgColor: colors.bg,
          compact: true,
          candles: list,
          visibleFromIdx: i0,
          visibleToIdx: i1,
          xOfIdx: (idx: number) => ts.logicalToCoordinate(idx as any) ?? -9999,
        });
      }

      const openTradesForTile = simTradesRef.current.filter(
        (t) => t.status === 'OPEN' && matchesChartSymbol(t.symbol, t.source, curSlot.sym, curSlot.src)
      );
      const holdingsForTile = holdingsRef.current.filter(
        (h) => h.qty > 0 && matchesChartSymbol(h.symbol, h.source, curSlot.sym, curSlot.src)
      );
      const netPosTile = computeNetSymbolPosition(openTradesForTile, holdingsForTile, last.c, 84.5);
      if (netPosTile) {
        const yCurPos = main.priceToCoordinate(last.c);
        const netParts = formatNetPositionLineParts(
          netPosTile,
          stNow.quickTradeShowPnl !== false
        );
        const leftBadgeNearCur =
          chg24hTileBox != null &&
          yCurPos != null &&
          Math.abs((chg24hTileBox.y0 + chg24hTileBox.y1) / 2 - yCurPos) < 16;
        const leftAnchorX = leftBadgeNearCur
          ? chg24hTileBox!.x1 + 3
          : axisLayout.axisWidth + 3;

        const occupiedBoxes: CanvasRectBox[] = [];
        if (chg24hTileBox) {
          occupiedBoxes.push(chg24hTileBox);
        }
        if (yCurPos != null && Number.isFinite(yCurPos)) {
          for (const tr of openTradesForTile) {
            const pts = [tr.entryPrice, tr.stopLoss, tr.takeProfit, tr.tp1Price];
            for (const pVal of pts) {
              if (pVal == null || !Number.isFinite(pVal) || pVal <= 0) continue;
              const yLineP = main.priceToCoordinate(pVal);
              if (yLineP != null && Math.abs(yLineP - yCurPos) < 10) {
                occupiedBoxes.push({
                  x0: leftAnchorX,
                  y0: yLineP - 2,
                  x1: Math.min(W, leftAnchorX + 200),
                  y1: yLineP + 2,
                });
              }
            }
          }
        }
        if (yCurPos != null && Number.isFinite(yCurPos)) {
          const tsTile = chart.timeScale();
          const lrTile = tsTile.getVisibleLogicalRange();
          const ti0 = lrTile ? Math.max(0, Math.floor(lrTile.from)) : Math.max(0, list.length - 60);
          const ti1 = lrTile ? Math.min(list.length - 1, Math.ceil(lrTile.to)) : list.length - 1;
          const slotTile = lrTile
            ? tsTile.width() / Math.max(1, lrTile.to - lrTile.from + 1)
            : tsTile.width() / Math.max(1, list.length);
          const halfBarW = Math.max(1.5, slotTile * 0.45);
          for (let ci = ti0; ci <= ti1; ci++) {
            const bar = list[ci];
            if (!bar) continue;
            const yH = main.priceToCoordinate(bar.h);
            const yL = main.priceToCoordinate(bar.l);
            if (yH == null || yL == null) continue;
            const topY = Math.min(yH, yL);
            const botY = Math.max(yH, yL);
            if (botY < yCurPos - 12 || topY > yCurPos + 12) continue;
            const cxBar = tsTile.logicalToCoordinate(ci as any) ?? -9999;
            occupiedBoxes.push({
              x0: cxBar - halfBarW,
              y0: topY,
              x1: cxBar + halfBarW,
              y1: botY,
            });
          }
        }

        drawCurrentPricePositionTag({
          ctx: g,
          yCur: yCurPos,
          leftAnchorX,
          plotRightX: W,
          plotTopY: 0,
          plotHeight: plotH,
          sideTag: netParts.sideTag,
          qtyText: netParts.qtyText,
          returnText: netParts.returnText,
          compactReturnText: netParts.compactReturnText,
          netSide: netParts.netSide,
          isProfit: netParts.isProfit,
          colors,
          occupiedBoxes,
          compact: true,
        });
      }

      drawInsideLeftAxis({
        ctx: g,
        plotHeight: plotH,
        series: main,
        currentPrice: last.c,
        isUp: last.c >= last.o,
        hoverY: pointerYRef.current,
        formatPrice: fp,
        colors,
        layout: axisLayout,
        levelBadges: allAxisBadges,
        maxTicks: 5,
        fixedStep: safeFixedStep,
      });

      const showSessions = settingsRef.current.sessionAxisOn !== false;
      const showMacroPins =
        settingsRef.current.macroEventsOn !== false && macroEventsRef.current.length > 0;
      if (showSessions || showMacroPins) {
        const tsAxis = chart.timeScale();
        const visRange = tsAxis.getVisibleLogicalRange();
        if (visRange) {
          const slotPx = tsAxis.width() / Math.max(1, visRange.to - visRange.from + 1);
          const xOf = (idx: number) => {
            const x = tsAxis.logicalToCoordinate(idx as any);
            return x == null ? -9999 : x;
          };
          const plotLeftX = Math.min(W - 40, axisLayout.axisWidth + 2);
          if (showSessions) {
            drawGlobalSessionXAxis({
              ctx: g,
              candles: list,
              tf: curFeed.tf,
              visibleFromIdx: visRange.from,
              visibleToIdx: visRange.to,
              slotPx,
              plotLeftX,
              plotRightX: W,
              plotTopY: 0,
              axisTopY: plotH,
              axisBottomY: H,
              xOfLogical: xOf,
              theme: themeRef.current,
              bgColor: colors.bg,
              textColor: colors.tx,
              mutedColor: colors.mute,
              enabledMarkets: settingsRef.current.sessionAxisMarkets,
              showVerticalLines: false,
              compact: true,
            });
          }
          if (showMacroPins) {
            drawMacroEventOverlay({
              ctx: g,
              candles: list,
              tf: curFeed.tf,
              visibleFromIdx: visRange.from,
              visibleToIdx: visRange.to,
              slotPx,
              plotLeftX,
              plotRightX: W,
              plotTopY: 0,
              axisTopY: plotH,
              xOfLogical: xOf,
              events: macroEventsRef.current,
              theme: themeRef.current,
              bgColor: colors.bg,
              textColor: colors.tx,
              mutedColor: colors.mute,
              compact: true,
            });
          }
        }
      }
    };
    paintAxisFnRef.current = paintAxis;

    const scheduleAxis = () => {
      if (axisRafRef.current) return;
      axisRafRef.current = requestAnimationFrame(paintAxis);
    };

    const onVisibleTimeChange = (r: { from: any; to: any } | null) => {
      scheduleAxis();
      if (!r || syncingRangeRef.current || performance.now() < suppressRangeUntilRef.current) return;
      const from = Number(r.from);
      const to = Number(r.to);
      if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return;
      onBroadcastRange({ sourceId: slot.id, from, to });
    };

    const onCrosshairMove = (p: any) => {
      scheduleAxis();
      if (p && p.point && p.time !== undefined && isHoveredRef.current) {
        const tSec = Number(p.time);
        const idx = findNearestIdx(barTimesRef.current, tSec);
        setHoverIdx(idx >= 0 ? idx : null);
        if (Number.isFinite(tSec)) {
          onBroadcastCrosshair({ sourceId: slot.id, timeSec: tSec });
        }
      } else if (isHoveredRef.current) {
        setHoverIdx(null);
        onBroadcastCrosshair({ sourceId: slot.id, timeSec: null });
      }
    };

    chart.timeScale().subscribeVisibleTimeRangeChange(onVisibleTimeChange);
    chart.subscribeCrosshairMove(onCrosshairMove);

    const onEnter = () => {
      isHoveredRef.current = true;
    };
    const onMove = (e: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      pointerYRef.current = e.clientY - rect.top;
      scheduleAxis();
    };
    const onLeave = () => {
      isHoveredRef.current = false;
      pointerYRef.current = null;
      setHoverIdx(null);
      onBroadcastCrosshair({ sourceId: slot.id, timeSec: null });
      scheduleAxis();
    };
    const ro = new ResizeObserver(() => scheduleAxis());
    ro.observe(host);
    host.addEventListener('pointerenter', onEnter);
    host.addEventListener('pointermove', onMove, { passive: true });
    host.addEventListener('pointerleave', onLeave);

    return () => {
      ro.disconnect();
      if (axisRafRef.current) cancelAnimationFrame(axisRafRef.current);
      host.removeEventListener('pointerenter', onEnter);
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
      chart.timeScale().unsubscribeVisibleTimeRangeChange(onVisibleTimeChange);
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      mainTypeRef.current = null;
      overlaySeriesRef.current = {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot.id]);

  // Register imperative sync controls with parent grid
  useEffect(() => {
    registerControls(slot.id, {
      fitAll() {
        const ch = chartRef.current;
        if (!ch) return;
        suppressRangeUntilRef.current = performance.now() + 250;
        ch.timeScale().applyOptions({ rightOffset: 2 });
        ch.timeScale().fitContent();
        ch.priceScale('right').applyOptions({ autoScale: true });
      },
      resetView() {
        const ch = chartRef.current;
        const n = candlesRef.current.length;
        if (!ch || !n) return;
        suppressRangeUntilRef.current = performance.now() + 250;
        const count = Math.min(100, n);
        ch.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - count + 1), to: n + 1 });
        ch.priceScale('right').applyOptions({ autoScale: true });
      },
      applySyncedRange(from: number, to: number) {
        if (!syncRange) return;
        const ch = chartRef.current;
        const times = barTimesRef.current;
        if (!ch || times.length < 2) return;
        const minT = times[0];
        const maxT = times[times.length - 1];
        if (to < minT || from > maxT) return;

        let safeFrom = Math.max(minT, from);
        let safeTo = Math.min(maxT, to);
        const iFrom = findNearestIdx(times, safeFrom);
        const iTo = findNearestIdx(times, safeTo);
        // Ensure at least 8 bars stay visible if zooming in on a lower timeframe pane
        if (iTo - iFrom < 8 && times.length >= 8) {
          const midIdx = Math.round((iFrom + iTo) / 2);
          const half = 6;
          const loIdx = Math.max(0, Math.min(times.length - 12, midIdx - half));
          const hiIdx = Math.min(times.length - 1, loIdx + 12);
          safeFrom = times[loIdx];
          safeTo = times[hiIdx];
        }
        if (safeFrom >= safeTo) return;
        syncingRangeRef.current = true;
        suppressRangeUntilRef.current = performance.now() + 180;
        try {
          ch.timeScale().setVisibleRange({ from: safeFrom as any, to: safeTo as any });
        } catch {
          // ignore
        } finally {
          syncingRangeRef.current = false;
        }
      },
      applySyncedCrosshair(timeSec: number | null) {
        if (!syncCrosshair) return;
        const ch = chartRef.current;
        const series = mainSeriesRef.current;
        const times = barTimesRef.current;
        const list = candlesRef.current;
        if (!ch || !series || !times.length) return;
        if (timeSec == null) {
          setHoverIdx(null);
          try {
            ch.clearCrosshairPosition();
          } catch {
            // ignore
          }
          return;
        }
        const idx = findNearestIdx(times, timeSec);
        if (idx < 0 || !list[idx]) return;
        setHoverIdx(idx);
        try {
          ch.setCrosshairPosition(list[idx].c, times[idx] as any, series);
        } catch {
          // ignore
        }
      },
    });
    return () => registerControls(slot.id, null);
  }, [slot.id, registerControls, syncCrosshair, syncRange]);

  // React to theme, timezone, and Y-axis mode/grid updates
  useEffect(() => {
    const ch = chartRef.current;
    if (!ch) return;
    const C = getCssColors(theme);
    const tz = settings.chartTz || INDIA_TZ;
    const horzGridVisible = settings.yAxisGridOn === false;
    const priceMode =
      settings.yAxisMode === 'log' ? LWC.PriceScaleMode.Logarithmic : LWC.PriceScaleMode.Normal;
    ch.applyOptions({
      layout: { background: { type: LWC.ColorType.Solid, color: 'rgba(0, 0, 0, 0)' }, textColor: C.mute },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid, visible: horzGridVisible } },
      crosshair: {
        vertLine: { color: C.mute, labelBackgroundColor: C.mute },
        horzLine: { color: C.mute, labelBackgroundColor: C.mute },
      },
      rightPriceScale: { borderColor: C.line, mode: priceMode },
      timeScale: {
        borderColor: C.line,
        tickMarkFormatter: ((t: number, type: number) => lwTick(t, type, tz)) as any,
      },
      localization: {
        timeFormatter: (t: number) => fmtT(t * 1000, tz),
      },
    });
    paintAxisFnRef.current();
  }, [
    theme,
    settings.chartTz,
    settings.sessionAxisOn,
    settings.sessionAxisMarkets,
    settings.macroEventsOn,
    settings.keyLevelsOn,
    settings.candleClusterOn,
    settings.candleClusterLevels,
    settings.yAxisMode,
    settings.yAxisStep,
    settings.yAxisSpan,
    settings.yAxisGridOn,
    settings.quickTradeShowPnl,
    simTrades,
    holdings,
    relevantMacroEvents,
  ]);

  // Apply series data + lightweight overlays
  useEffect(() => {
    const ch = chartRef.current;
    if (!ch) return;
    candlesRef.current = candles;
    barTimesRef.current = candles.map((c) => Math.floor(c.t / 1000));

    const C = getCssColors(theme);
    const type = settings.ctype === 'ha' ? 'candle' : settings.ctype;

    if (!mainSeriesRef.current || mainTypeRef.current !== type) {
      Object.values(overlaySeriesRef.current).forEach((s) => ch.removeSeries(s));
      overlaySeriesRef.current = {};
      if (mainSeriesRef.current) ch.removeSeries(mainSeriesRef.current);
      const common = { priceLineVisible: true, lastValueVisible: true };
      mainSeriesRef.current =
        type === 'line'
          ? ch.addLineSeries({ ...common, lineWidth: 2, color: C.e2 })
          : type === 'area'
            ? ch.addAreaSeries({
                ...common,
                lineWidth: 2,
                lineColor: C.e2,
                topColor: 'rgba(59, 130, 246, 0.22)',
                bottomColor: 'rgba(59, 130, 246, 0.02)',
              })
            : type === 'ohlc'
              ? ch.addBarSeries({ ...common, thinBars: false, upColor: C.up, downColor: C.down })
              : ch.addCandlestickSeries({
                  ...common,
                  borderVisible: false,
                  upColor: C.up,
                  downColor: C.down,
                  wickUpColor: C.up,
                  wickDownColor: C.down,
                });
      mainTypeRef.current = type;
    }

    if (!candles.length) {
      mainSeriesRef.current.setData([]);
      if (volSeriesRef.current) volSeriesRef.current.setData([]);
      return;
    }

    const showVolUnderlay = settings.volumeUnderlayOn !== false;
    ch.priceScale('right').applyOptions({
      scaleMargins: { top: 0.04, bottom: showVolUnderlay ? 0.11 : 0.04 },
    });
    if (!volSeriesRef.current) {
      volSeriesRef.current = ch.addHistogramSeries({
        priceFormat: { type: 'volume' },
        priceScaleId: 'vol-underlay',
        priceLineVisible: false,
        lastValueVisible: false,
      });
      ch.priceScale('vol-underlay').applyOptions({
        scaleMargins: { top: 0.9, bottom: 0 },
        borderVisible: false,
        visible: false,
      });
    }
    if (showVolUnderlay) {
      volSeriesRef.current.setData(
        candles.map((b) => ({
          time: Math.floor(b.t / 1000) as any,
          value: Number.isFinite(b.v) && b.v >= 0 ? b.v : 0,
          color: b.c >= b.o ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)',
        }))
      );
    } else {
      volSeriesRef.current.setData([]);
    }

    const lastPrice = candles[candles.length - 1].c;
    const prec = lastPrice >= 1000 ? 2 : lastPrice >= 10 ? 2 : lastPrice >= 1 ? 3 : 5;
    const safeSpan =
      settings.yAxisMode !== 'log' ? resolveSafeAxisSpan(settings.yAxisSpan, lastPrice) : 0;
    mainSeriesRef.current.applyOptions({
      priceFormat: { type: 'price', precision: prec, minMove: Math.pow(10, -prec) },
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
    const yScaleChanged =
      prevYScaleRef.current.span !== settings.yAxisSpan ||
      prevYScaleRef.current.mode !== settings.yAxisMode;
    prevYScaleRef.current = { span: settings.yAxisSpan, mode: settings.yAxisMode };

    const srcBars = settings.ctype === 'ha' ? heikin(candles) : candles;
    const firstLoad = candlesRef.current.length > 0 && !ch._hasInitialFit;
    if (firstLoad || safeSpan > 0 || yScaleChanged) {
      ch.priceScale('right').applyOptions({ autoScale: true });
    }

    if (type === 'line' || type === 'area') {
      mainSeriesRef.current.setData(
        srcBars.map((b) => ({ time: Math.floor(b.t / 1000) as any, value: b.c }))
      );
    } else {
      mainSeriesRef.current.setData(
        srcBars.map((b) => ({
          time: Math.floor(b.t / 1000) as any,
          open: b.o,
          high: b.h,
          low: b.l,
          close: b.c,
        }))
      );
    }

    // Optional EMA 20 / 50 & Bollinger overlays respecting Toolbar state
    const setOverlay = (key: string, vals: (number | null)[] | null, color: string) => {
      let ser = overlaySeriesRef.current[key];
      if (!vals) {
        if (ser) ser.setData([]);
        return;
      }
      if (!ser) {
        ser = ch.addLineSeries({
          color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        overlaySeriesRef.current[key] = ser;
      } else {
        ser.applyOptions({ color });
      }
      const pts: { time: any; value: number }[] = [];
      for (let i = 0; i < candles.length; i++) {
        const v = vals[i];
        if (v != null && Number.isFinite(v)) {
          pts.push({ time: Math.floor(candles[i].t / 1000), value: v });
        }
      }
      ser.setData(pts);
    };

    if (!settings.cleanChart && settings.ema && candles.length >= 20) {
      const a = analyze(candles);
      setOverlay('ema20', a.e20, C.e1);
      setOverlay('ema50', a.e50, C.e2);
    } else {
      setOverlay('ema20', null, C.e1);
      setOverlay('ema50', null, C.e2);
    }

    if (!settings.cleanChart && settings.bbOn && candles.length >= 20) {
      const b = boll(candles, 20, 2);
      setOverlay('bbu', b.up, C.bb);
      setOverlay('bbl', b.lo, C.bb);
    } else {
      setOverlay('bbu', null, C.bb);
      setOverlay('bbl', null, C.bb);
    }

    if (firstLoad) {
      ch._hasInitialFit = true;
      suppressRangeUntilRef.current = performance.now() + 250;
      const count = Math.min(90, candles.length);
      ch.timeScale().setVisibleLogicalRange({
        from: Math.max(0, candles.length - count + 1),
        to: candles.length + 1,
      });
    }
    if (axisRafRef.current) cancelAnimationFrame(axisRafRef.current);
    axisRafRef.current = requestAnimationFrame(() => {
      axisRafRef.current = 0;
      paintAxisFnRef.current();
    });
  }, [
    candles,
    settings.ctype,
    settings.cleanChart,
    settings.ema,
    settings.bbOn,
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
    settings.volumeUnderlayOn,
    settings.yAxisMode,
    settings.yAxisSpan,
    settings.yAxisStep,
    settings.yAxisGridOn,
    theme,
  ]);

  // Compute live & hovered stats for header readout
  const activeIdx = hoverIdx != null && candles[hoverIdx] ? hoverIdx : candles.length - 1;
  const bar = activeIdx >= 0 ? candles[activeIdx] : null;
  const firstBar = candles.length ? candles[0] : null;
  const pctMove =
    bar && firstBar && firstBar.o > 0 ? ((bar.c - firstBar.o) / firstBar.o) * 100 : null;

  const commitTickerInput = (raw: string) => {
    const clean = raw.trim().toUpperCase();
    setEditingTicker(false);
    if (!clean || clean === slot.sym) {
      setTickerDraft(slot.sym);
      return;
    }
    const isBnPair =
      /USDT$/.test(clean) && !clean.includes('.') && !clean.startsWith('^') && !clean.includes('=');
    const knownBn = ASSETS.some((a) => a.s === clean || a.l === clean);
    let nextSym = clean;
    let nextSrc: SymbolSource = slot.src;
    if (knownBn && !clean.includes('USDT')) {
      const match = ASSETS.find((a) => a.l === clean);
      nextSym = match ? match.s : `${clean}USDT`;
      nextSrc = 'bn';
    } else if (isBnPair) {
      nextSrc = 'bn';
    } else {
      nextSrc = 'yf';
    }
    chartRef.current && (chartRef.current._hasInitialFit = false);
    onUpdateSlot(slot.id, { sym: nextSym, src: nextSrc });
  };

  return (
    <div className="td-card flex flex-col overflow-hidden">
      {/* Pane Header */}
      <div className="px-2.5 py-1.5 border-b border-[var(--line)] bg-[var(--surface)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              liveState === 'live'
                ? 'bg-emerald-500'
                : liveState === 'error'
                  ? 'bg-rose-500'
                  : 'bg-amber-500'
            }`}
            title={`Pane ${index + 1} · ${feedCfg.market.toUpperCase()} · ${liveState}`}
          />

          {editingTicker ? (
            <input
              type="text"
              autoFocus
              value={tickerDraft}
              onChange={(e) => setTickerDraft(e.target.value)}
              onBlur={() => commitTickerInput(tickerDraft)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTickerInput(tickerDraft);
                if (e.key === 'Escape') {
                  setTickerDraft(slot.sym);
                  setEditingTicker(false);
                }
              }}
              aria-label="Edit chart symbol"
              className="w-28 px-1.5 py-0.5 text-xs font-mono font-semibold rounded border border-blue-500 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none"
            />
          ) : (
            <div className="flex items-center gap-1 min-w-0">
              <select
                value={
                  QUICK_TICKER_OPTIONS.some((o) => o.sym === slot.sym) ? slot.sym : '__custom__'
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__type__') {
                    setEditingTicker(true);
                    return;
                  }
                  const opt = QUICK_TICKER_OPTIONS.find((o) => o.sym === val);
                  if (opt) {
                    if (chartRef.current) chartRef.current._hasInitialFit = false;
                    onUpdateSlot(slot.id, { sym: opt.sym, src: opt.src });
                  }
                }}
                aria-label={`Select symbol for pane ${index + 1}`}
                className="max-w-[140px] px-1.5 py-0.5 text-xs font-mono font-semibold rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
              >
                {!QUICK_TICKER_OPTIONS.some((o) => o.sym === slot.sym) && (
                  <option value="__custom__">{slot.sym}</option>
                )}
                <option value="__type__">Type ticker…</option>
                {['Crypto', 'Indices', 'Commodities & FX', 'Equities'].map((grp) => (
                  <optgroup key={grp} label={grp}>
                    {QUICK_TICKER_OPTIONS.filter((o) => o.group === grp).map((o) => (
                      <option key={o.sym} value={o.sym}>
                        {o.sym} · {o.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setEditingTicker(true)}
                title="Double-click or click to type any custom symbol (e.g. BTCUSDT, NVDA, RELIANCE.NS)"
                className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 truncate max-w-[110px] hidden sm:inline cursor-pointer"
              >
                {slotDisplayName(slot)}
              </button>
            </div>
          )}

          <select
            value={feedCfg.tf}
            onChange={(e) => {
              if (chartRef.current) chartRef.current._hasInitialFit = false;
              onUpdateSlot(slot.id, { tf: e.target.value });
            }}
            aria-label={`Timeframe for pane ${index + 1}`}
            className="px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
          >
            {availTfs.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0 tabular-nums">
          {bar && (
            <div className="flex items-baseline gap-1.5 font-mono text-xs">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {fp(bar.c)}
              </span>
              {pctMove != null && (
                <span
                  className={`text-[11px] font-semibold ${
                    pctMove >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {pctMove >= 0 ? '+' : ''}
                  {pctMove.toFixed(2)}%
                </span>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setReloadTick((x) => x + 1)}
            title="Reload chart series"
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => onPromote(slot)}
            title="Expand to single primary chart (1×1)"
            className="p-1 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Synchronized Hover OHLC Bar */}
      <div className="px-2.5 py-0.5 border-b border-[var(--line)]/60 text-[10px] font-mono text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2 tabular-nums">
        {bar ? (
          <span className="truncate">
            O <strong className="text-slate-700 dark:text-slate-200">{fp(bar.o)}</strong> · H{' '}
            <strong className="text-slate-700 dark:text-slate-200">{fp(bar.h)}</strong> · L{' '}
            <strong className="text-slate-700 dark:text-slate-200">{fp(bar.l)}</strong> · C{' '}
            <strong className="text-slate-700 dark:text-slate-200">{fp(bar.c)}</strong>
          </span>
        ) : (
          <span>{loading ? 'Loading candles…' : error || 'No bars'}</span>
        )}
        <span className="shrink-0 opacity-75">
          {bar ? fmtT(bar.t, settings.chartTz || INDIA_TZ) : `${feedCfg.market.toUpperCase()} · ${feedCfg.tf}`}
        </span>
      </div>

      {/* Chart Canvas */}
      <div className="relative w-full bg-[var(--chart)]" style={{ height: `${heightPx}px` }}>
        <canvas
          ref={bgCvRef}
          className="absolute inset-0 z-0 pointer-events-none"
          aria-hidden="true"
        />
        <div ref={hostRef} className="relative z-[1] w-full h-full" />
        <canvas
          ref={cvRef}
          className="absolute inset-0 z-10 pointer-events-none"
          aria-hidden="true"
        />
        {loading && candles.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center bg-[var(--chart)]/80 text-xs text-slate-500">
            Loading {slot.sym} ({feedCfg.tf})…
          </div>
        )}
        {error && candles.length === 0 && !loading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--chart)]/90 px-4 text-center">
            <span className="text-xs text-rose-500 font-medium">{error}</span>
            <button
              type="button"
              onClick={() => setReloadTick((x) => x + 1)}
              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export const MultiChartGrid = forwardRef<MultiChartGridHandle, MultiChartGridProps>(
  (
    {
      layoutMode,
      slots,
      activeSym,
      activeSrc,
      activeTf,
      activeDataSource,
      theme,
      settings,
      onUpdateSlots,
      onPromoteSlot,
      onExitMultiChart,
      onFullscreenChange,
      onToast,
      toolbarNode,
    },
    ref
  ) => {
    const wrapRef = useRef<HTMLDivElement>(null);
    const controlsRef = useRef<Map<string, PaneControls>>(new Map());
    const [syncCrosshair, setSyncCrosshair] = useState(true);
    const [syncRange, setSyncRange] = useState(true);
    const [winH, setWinH] = useState<number>(() =>
      typeof window !== 'undefined' ? window.innerHeight : 860
    );
    const [nativeFullscreen, setNativeFullscreen] = useState(false);
    const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
    const pseudoFullscreenRef = useRef(false);
    pseudoFullscreenRef.current = pseudoFullscreen;
    const isMultiFullscreen = nativeFullscreen || pseudoFullscreen;

    useEffect(() => {
      const onResize = () => setWinH(window.innerHeight);
      const onFsChange = () => {
        setNativeFullscreen(Boolean(wrapRef.current && document.fullscreenElement === wrapRef.current));
      };
      const onEsc = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && pseudoFullscreenRef.current) {
          setPseudoFullscreen(false);
        }
      };
      window.addEventListener('resize', onResize);
      document.addEventListener('fullscreenchange', onFsChange);
      window.addEventListener('keydown', onEsc);
      return () => {
        window.removeEventListener('resize', onResize);
        document.removeEventListener('fullscreenchange', onFsChange);
        window.removeEventListener('keydown', onEsc);
      };
    }, []);

    useEffect(() => {
      onFullscreenChange?.(isMultiFullscreen);
    }, [isMultiFullscreen, onFullscreenChange]);

    const visibleCount = layoutMode === '2x1' ? 2 : 4;
    const visibleSlots = slots.slice(0, visibleCount);
    const paneHeight = useMemo(() => {
      if (isMultiFullscreen) {
        return layoutMode === '2x1'
          ? Math.max(420, winH - 125)
          : Math.max(260, Math.floor((winH - 160) / 2));
      }
      return layoutMode === '2x1'
        ? Math.max(480, Math.min(820, winH - 195))
        : Math.max(320, Math.min(460, Math.floor((winH - 225) / 2)));
    }, [isMultiFullscreen, layoutMode, winH]);

    const registerControls = useCallback((id: string, controls: PaneControls | null) => {
      if (controls) controlsRef.current.set(id, controls);
      else controlsRef.current.delete(id);
    }, []);

    const handleBroadcastCrosshair = useCallback(
      (payload: SyncCrosshairPayload) => {
        if (!syncCrosshair) return;
        controlsRef.current.forEach((ctrl, id) => {
          if (id !== payload.sourceId) {
            ctrl.applySyncedCrosshair(payload.timeSec);
          }
        });
      },
      [syncCrosshair]
    );

    const handleBroadcastRange = useCallback(
      (payload: SyncRangePayload) => {
        if (!syncRange) return;
        controlsRef.current.forEach((ctrl, id) => {
          if (id !== payload.sourceId) {
            ctrl.applySyncedRange(payload.from, payload.to);
          }
        });
      },
      [syncRange]
    );

    useImperativeHandle(
      ref,
      () => ({
        fitAll() {
          controlsRef.current.forEach((c) => c.fitAll());
        },
        resetView() {
          controlsRef.current.forEach((c) => c.resetView());
        },
        toggleFullscreen() {
          const el = wrapRef.current;
          if (!el) return;
          if (document.fullscreenElement === el) {
            document.exitFullscreen().catch(() => setNativeFullscreen(false));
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
        },
      }),
      []
    );

    const { events: macroEvents } = useMacroCalendarEvents(true);

    const handleUpdateSlot = useCallback(
      (id: string, patch: Partial<MultiChartSlot>) => {
        onUpdateSlots(slots.map((s) => (s.id === id ? { ...s, ...patch } : s)));
      },
      [slots, onUpdateSlots]
    );

    const applyPreset = (preset: 'multiTf' | 'crypto' | 'macro' | 'india') => {
      if (preset === 'multiTf') {
        const useSrc: SymbolSource = activeSrc === 'nse' ? 'yf' : activeSrc;
        const useSym =
          activeSrc === 'nse' && !activeSym.endsWith('.NS')
            ? `${activeSym}.NS`
            : activeSym || 'BTCUSDT';
        const tfs = layoutMode === '2x1' ? ['15m', '1d'] : ['5m', '15m', '1h', '1d'];
        onUpdateSlots(
          slots.map((s, idx) => ({
            ...s,
            sym: useSym,
            src: useSrc,
            dataSource: activeDataSource,
            tf: tfs[idx] || '1d',
          }))
        );
        return;
      }
      if (preset === 'crypto') {
        const syms = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];
        const safeTf = TFS.includes(activeTf as (typeof TFS)[number]) ? activeTf : '1h';
        onUpdateSlots(
          slots.map((s, idx) => ({
            ...s,
            sym: syms[idx] || s.sym,
            src: 'bn',
            tf: safeTf,
            dataSource: activeDataSource,
          }))
        );
        return;
      }
      if (preset === 'macro') {
        const defs: { sym: string; src: SymbolSource; tf: string }[] = [
          { sym: 'BTCUSDT', src: 'bn', tf: '1h' },
          { sym: '^NDX', src: 'yf', tf: '1h' },
          { sym: 'GC=F', src: 'yf', tf: '1h' },
          { sym: 'DX-Y.NYB', src: 'yf', tf: '1h' },
        ];
        onUpdateSlots(
          slots.map((s, idx) => ({
            ...s,
            ...(defs[idx] || defs[0]),
            dataSource: 'spot',
          }))
        );
        return;
      }
      const indiaDefs: { sym: string; src: SymbolSource; tf: string }[] = [
        { sym: '^NSEI', src: 'yf', tf: '1d' },
        { sym: '^NSEBANK', src: 'yf', tf: '1d' },
        { sym: 'RELIANCE.NS', src: 'yf', tf: '1d' },
        { sym: 'TCS.NS', src: 'yf', tf: '1d' },
      ];
      onUpdateSlots(
        slots.map((s, idx) => ({
          ...s,
          ...(indiaDefs[idx] || indiaDefs[0]),
          dataSource: 'spot',
        }))
      );
    };

    const pillBtnClass =
      'px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors cursor-pointer';

    return (
      <div
        ref={wrapRef}
        className={
          pseudoFullscreen
            ? 'fixed inset-0 z-[100] w-screen h-screen bg-[var(--page)] p-1.5 overflow-y-auto space-y-1.5 flex flex-col'
            : nativeFullscreen
              ? 'w-screen h-screen bg-[var(--page)] p-1.5 overflow-y-auto space-y-1.5 flex flex-col'
              : 'space-y-1.5'
        }
      >
        {toolbarNode}
        {/* Multi-Chart Workspace Control Bar */}
        <div className="td-card px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
              Grid Preset
            </span>
            <button
              type="button"
              onClick={() => applyPreset('multiTf')}
              className={pillBtnClass}
              title={`Load ${activeSym} across multiple timeframes`}
            >
              Multi-TF · {activeSym}
            </button>
            <button type="button" onClick={() => applyPreset('crypto')} className={pillBtnClass}>
              Crypto Leaders
            </button>
            <button type="button" onClick={() => applyPreset('macro')} className={pillBtnClass}>
              Global Macro
            </button>
            <button type="button" onClick={() => applyPreset('india')} className={pillBtnClass}>
              India Benchmarks
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSyncCrosshair((v) => !v)}
              aria-pressed={syncCrosshair}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                syncCrosshair
                  ? 'border-blue-500/60 bg-blue-50/70 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
                  : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
              }`}
              title="Synchronize cursor crosshair timestamp across charts"
            >
              {syncCrosshair ? <Link2 className="w-3 h-3" /> : <Unlink2 className="w-3 h-3" />}
              <span>Sync Crosshair</span>
            </button>

            <button
              type="button"
              onClick={() => setSyncRange((v) => !v)}
              aria-pressed={syncRange}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                syncRange
                  ? 'border-blue-500/60 bg-blue-50/70 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
                  : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
              }`}
              title="Synchronize pan & zoom time window across charts"
            >
              {syncRange ? <Link2 className="w-3 h-3" /> : <Unlink2 className="w-3 h-3" />}
              <span>Sync Scroll</span>
            </button>

            <button
              type="button"
              onClick={() => controlsRef.current.forEach((c) => c.resetView())}
              className={pillBtnClass}
              title="Reset zoom on all grid charts"
            >
              <span className="inline-flex items-center gap-1">
                <RotateCcw className="w-3 h-3" />
                Reset Grid
              </span>
            </button>

            <button
              type="button"
              onClick={onExitMultiChart}
              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Single 1×1
            </button>

            {isMultiFullscreen && (
              <button
                type="button"
                onClick={() => {
                  if (document.fullscreenElement === wrapRef.current) {
                    document.exitFullscreen().catch(() => setNativeFullscreen(false));
                  }
                  setPseudoFullscreen(false);
                }}
                title="Exit fullscreen (F / Esc)"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-blue-500/60 bg-blue-50/70 dark:bg-blue-950/40 text-[11px] font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Minimize2 className="w-3 h-3" />
                <span>Exit Fullscreen</span>
              </button>
            )}
          </div>
        </div>

        {/* Synchronized Chart Grid */}
        <div
          className={`grid gap-2 ${
            layoutMode === '2x1' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1 lg:grid-cols-2'
          }`}
        >
          {visibleSlots.map((slot, idx) => (
            <MultiChartPane
              key={slot.id}
              slot={slot}
              index={idx}
              heightPx={paneHeight}
              theme={theme}
              settings={settings}
              macroEvents={macroEvents}
              syncCrosshair={syncCrosshair}
              syncRange={syncRange}
              registerControls={registerControls}
              onBroadcastCrosshair={handleBroadcastCrosshair}
              onBroadcastRange={handleBroadcastRange}
              onUpdateSlot={handleUpdateSlot}
              onPromote={onPromoteSlot}
            />
          ))}
        </div>
      </div>
    );
  }
);
MultiChartGrid.displayName = 'MultiChartGrid';
