import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp } from 'lucide-react';
import {
  Candle,
  CandlePatternGroupId,
  ChartLayoutMode,
  MultiChartSlot,
  NavGroupId,
  NseRangeConfig,
  OrderBookGrouped,
  PatternCategory,
  SessionDef,
  SimPrefillTarget,
  SymbolMode,
  SymbolSource,
  UnifiedNotification,
  ViewId,
  WorkspacePreset,
} from './types';
import {
  binanceRest,
  computeMacroAlerts,
  fetchFastestBinanceKlines,
  fetchNseKlines,
  loadKlines,
  nseDefault,
} from './services/marketApi';
import {
  applyFastCandleDelta,
  binanceTfToMs,
  subscribeFastBinanceCandles,
  subscribeMiniTickers,
} from './services/binanceWs';
import {
  TV_MONITORED_TICKERS,
  getTickerMarketStatus,
} from './services/tradingViewTicker';
import {
  ASSETS,
  DEFAULT_SESSIONS,
  NAV_GROUPS,
  NORMAL_TFS,
  NSE_TFS,
  TFS,
  VIEW_LABELS,
} from './services/symbols';
import {
  ChartTimezone,
  clamp,
  fp,
  getSavedSessions,
  readStorageJson,
  readStorageString,
  writeStorageJson,
  writeStorageString,
} from './utils/format';
import { boll, heikin, indicators, priceIndicators } from './utils/indicators';
import {
  CANDLE_PATTERN_GROUPS,
  PATTERN_CATEGORIES,
  analyze,
  analyzeMajorVolatilityLevels,
  computeExtraStats,
  evaluate,
  smcAnalyze,
} from './utils/patterns';
import { LiveTicker, SnapshotState } from './components/LiveTicker';
import { GlobalSimAlertWatcher } from './components/GlobalSimAlertWatcher';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { NotificationCenterPopover } from './components/NotificationCenterPopover';
import { WorkspacePresetsModal } from './components/WorkspacePresetsModal';
import { Header } from './components/Header';
import { NavigationDrawer } from './components/NavigationDrawer';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import {
  ChartControlGroupId,
  ChartSettingsState,
  DEFAULT_CONTROL_GROUPS,
  NseRangeBar,
  Toolbar,
} from './components/Toolbar';
import { ChartContainer, ChartHandle } from './components/ChartContainer';
import { useAppData } from './contexts/AppDataContext';
import { GoogleSheetsProvider, useGoogleSheets } from './contexts/GoogleSheetsContext';
import { usePublishPageSheet } from './hooks/usePublishPageSheet';
import { isGlobalSoundMuted, setGlobalSoundMuted } from './utils/simAnalytics';
import { DEFAULT_SESSION_AXIS_MARKETS, GlobalSessionId } from './utils/marketSessions';
import type { PageSheetTable } from './types';
import type { MultiChartGridHandle } from './components/MultiChartGrid';
import type { WhalePrintPoint } from './components/LiveOrderFlowCharts';

const MultiChartGrid = lazy(() =>
  import('./components/MultiChartGrid').then((m) => ({ default: m.MultiChartGrid }))
);
const AnalysisLowerPanels = lazy(() =>
  import('./components/ChartAnalysisPanels').then((m) => ({ default: m.AnalysisLowerPanels }))
);
const ChartSidePanels = lazy(() =>
  import('./components/ChartAnalysisPanels').then((m) => ({ default: m.ChartSidePanels }))
);
const ScoreGuideView = lazy(() =>
  import('./components/ChartAnalysisPanels').then((m) => ({ default: m.ScoreGuideView }))
);
const CryptoMarketsView = lazy(() =>
  import('./components/CryptoMarketsView').then((m) => ({ default: m.CryptoMarketsView }))
);
const CoinInfoTab = lazy(() =>
  import('./components/CoinInfoTab').then((m) => ({ default: m.CoinInfoTab }))
);
const LiveOrderFlowCharts = lazy(() =>
  import('./components/LiveOrderFlowCharts').then((m) => ({ default: m.LiveOrderFlowCharts }))
);
const TvMarketView = lazy(() =>
  import('./components/TvMarketView').then((m) => ({ default: m.TvMarketView }))
);
const CorrelationMatrixView = lazy(() =>
  import('./components/CorrelationMatrixView').then((m) => ({ default: m.CorrelationMatrixView }))
);
const MarketNewsView = lazy(() =>
  import('./components/MarketNewsView').then((m) => ({ default: m.MarketNewsView }))
);
const ForexCalendarView = lazy(() =>
  import('./components/ForexCalendarView').then((m) => ({ default: m.ForexCalendarView }))
);
const MacroRelationsView = lazy(() =>
  import('./components/MacroRelationsView').then((m) => ({ default: m.MacroRelationsView }))
);
const CryptoConsolidatedDashboardView = lazy(() =>
  import('./components/CryptoConsolidatedDashboardView').then((m) => ({
    default: m.CryptoConsolidatedDashboardView,
  }))
);
const PriceForecastPanel = lazy(() =>
  import('./components/PriceForecastPanel').then((m) => ({ default: m.PriceForecastPanel }))
);
const CryptoFuturesPulseCard = lazy(() =>
  import('./components/CryptoFuturesPulseCard').then((m) => ({ default: m.CryptoFuturesPulseCard }))
);
const OptionChainView = lazy(() =>
  import('./components/OptionChainView').then((m) => ({ default: m.OptionChainView }))
);
const TickAnalysisView = lazy(() =>
  import('./components/TickAnalysisView').then((m) => ({ default: m.TickAnalysisView }))
);
const NseSuiteView = lazy(() =>
  import('./components/NseSuiteView').then((m) => ({ default: m.NseSuiteView }))
);
const NseYahooToolsPanel = lazy(() =>
  import('./components/StocksSuiteView').then((m) => ({ default: m.NseYahooToolsPanel }))
);
const StockSuiteTabStrip = lazy(() =>
  import('./components/NseFinancialsDashboard').then((m) => ({ default: m.StockSuiteTabStrip }))
);
const StockScreenerView = lazy(() =>
  import('./components/StockScreenerView').then((m) => ({ default: m.StockScreenerView }))
);
const PortfolioView = lazy(() =>
  import('./components/PortfolioView').then((m) => ({ default: m.PortfolioView }))
);
const VirtualTradeSimulatorView = lazy(() =>
  import('./components/VirtualTradeSimulatorView').then((m) => ({ default: m.VirtualTradeSimulatorView }))
);
const TradingToolsView = lazy(() =>
  import('./components/TradingToolsView').then((m) => ({ default: m.TradingToolsView }))
);
const StrategyBacktester = lazy(() =>
  import('./components/StrategyBacktester').then((m) => ({ default: m.StrategyBacktester }))
);
const GoogleSheetsSyncView = lazy(() =>
  import('./components/GoogleSheetsSyncView').then((m) => ({ default: m.GoogleSheetsSyncView }))
);

const ViewFallback = () => (
  <div className="space-y-4">
    <div className="td-card p-4 flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-2">
        <div className="td-skeleton h-4 w-48" />
        <div className="td-skeleton h-3 w-72" />
      </div>
      <div className="flex items-center gap-2">
        <div className="td-skeleton h-8 w-24" />
        <div className="td-skeleton h-8 w-28" />
      </div>
    </div>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
      <div className="td-card p-4 space-y-2">
        <div className="td-skeleton h-3 w-24" />
        <div className="td-skeleton h-6 w-32" />
        <div className="td-skeleton h-3 w-40" />
      </div>
      <div className="td-card p-4 space-y-2">
        <div className="td-skeleton h-3 w-28" />
        <div className="td-skeleton h-6 w-28" />
        <div className="td-skeleton h-3 w-36" />
      </div>
      <div className="td-card p-4 space-y-2">
        <div className="td-skeleton h-3 w-20" />
        <div className="td-skeleton h-6 w-36" />
        <div className="td-skeleton h-3 w-32" />
      </div>
    </div>
    <div className="td-card p-4 space-y-2.5">
      <div className="td-skeleton h-4 w-44" />
      <div className="td-skeleton h-9 w-full" />
      <div className="td-skeleton h-9 w-full" />
      <div className="td-skeleton h-9 w-full" />
    </div>
  </div>
);

const PREFS_KEY = 'trackerdesk-prefs-v1';
const THEME_KEY = 'cd-theme';
const SESSIONS_KEY = 'cd-session-defs-v2';
const MULTI_SLOTS_KEY = 'trackerdesk-multichart-v1';
const WORKSPACE_PRESETS_KEY = 'trackerdesk-workspace-presets-v1';
const NOTIFICATIONS_KEY = 'trackerdesk-notifications-v1';

const DEFAULT_CRYPTO_TF = '1h';

const STARTER_WORKSPACE_PRESETS: WorkspacePreset[] = [
  {
    id: 'starter-crypto-scalp',
    name: 'Crypto Scalping 1m + Orderflow',
    description: 'BTC Futures 1m with VWAP, 9/200 EMA & live imbalance',
    isStarter: true,
    nav: 'crypto',
    page: 'chart',
    sym: 'BTCUSDT',
    src: 'bn',
    tf: '1m',
    dataSource: 'fut',
    layoutMode: '1x1',
    cleanChart: false,
    overlays: { ema9_200: true, showVWAP: true, liveImbalanceOn: true, recentTradesOn: true },
    createdAtMs: 0,
  },
  {
    id: 'starter-multichart-2x2',
    name: '4-Pane Multi-Chart Desk',
    description: '2×2 synchronized crypto watchlist grid',
    isStarter: true,
    nav: 'crypto',
    page: 'chart',
    sym: 'BTCUSDT',
    src: 'bn',
    tf: '15m',
    dataSource: 'spot',
    layoutMode: '2x2',
    cleanChart: true,
    createdAtMs: 0,
  },
  {
    id: 'starter-nse-swing',
    name: 'NIFTY 50 Swing & Major Levels',
    description: 'Yahoo 15m chart with Supertrend & major levels',
    isStarter: true,
    nav: 'nseStk',
    page: 'yahooDaily',
    sym: '^NSEI',
    src: 'yf',
    tf: '15m',
    dataSource: 'spot',
    layoutMode: '1x1',
    cleanChart: false,
    overlays: { showST: true, srOn: true, majorVolLevelsOn: true },
    createdAtMs: 0,
  },
  {
    id: 'starter-sim-desk',
    name: 'Virtual Paper Trading Desk',
    description: 'Simulator, DCA, Journal & Live Price Alerts',
    isStarter: true,
    nav: 'tools',
    page: 'simulator',
    sym: 'BTCUSDT',
    src: 'bn',
    tf: '1h',
    dataSource: 'spot',
    layoutMode: '1x1',
    cleanChart: true,
    createdAtMs: 0,
  },
];

const DEFAULT_MULTI_SLOTS: MultiChartSlot[] = [
  { id: 'slot-1', sym: 'BTCUSDT', src: 'bn', tf: DEFAULT_CRYPTO_TF, dataSource: 'spot' },
  { id: 'slot-2', sym: 'ETHUSDT', src: 'bn', tf: DEFAULT_CRYPTO_TF, dataSource: 'spot' },
  { id: 'slot-3', sym: 'SOLUSDT', src: 'bn', tf: DEFAULT_CRYPTO_TF, dataSource: 'spot' },
  { id: 'slot-4', sym: 'BNBUSDT', src: 'bn', tf: DEFAULT_CRYPTO_TF, dataSource: 'spot' },
];

const DEFAULT_PATTERN_CATS: Record<PatternCategory, boolean> = PATTERN_CATEGORIES.reduce(
  (acc, c) => {
    acc[c.id] = true;
    return acc;
  },
  {} as Record<PatternCategory, boolean>
);

const DEFAULT_PATTERN_GROUPS: Record<CandlePatternGroupId, boolean> = CANDLE_PATTERN_GROUPS.reduce(
  (acc, g) => {
    acc[g.id] = true;
    return acc;
  },
  {} as Record<CandlePatternGroupId, boolean>
);

const DEFAULT_SETTINGS: ChartSettingsState = {
  ctype: 'candle',
  pane: 'none',
  panes: [],
  ema: false,
  ema9_200: false,
  bbOn: false,
  showSMA: false,
  showHMA: false,
  showVWMA: false,
  showVWAP: false,
  showVwapBands: false,
  showPSAR: false,
  showPivots: false,
  showIchi: false,
  showST: false,
  showKC: false,
  showDC: false,
  dayLevelsOn: true,
  refLevelsHidden: false,
  todayOpenLevelsOn: false,
  weekLevelsOn: false,
  monthLevelsOn: false,
  htfCandleLevelsOn: false,
  htfCandleTf: 'auto',
  prevDayLevelsOn: false,
  prevWeekLevelsOn: false,
  prevMonthLevelsOn: false,
  prevHtfLevelsOn: false,
  refOffscreenBadgesOn: true,
  refMidZoneOn: true,
  refPctAndBiasOn: true,
  swOn: false,
  chartPatternsOn: false,
  keyOnly: false,
  minScore: 40,
  patternCats: DEFAULT_PATTERN_CATS,
  patternLabelsOn: false,
  patternGroups: DEFAULT_PATTERN_GROUPS,
  srOn: false,
  majorVolLevelsOn: false,
  majorVolHideText: false,
  vpOn: false,
  vpRange: 'visible',
  vpStyle: 'va',
  rngOn: false,
  smcOn: false,
  projOn: false,
  sessionOn: false,
  sessionAxisOn: true,
  sessionAxisLinesOn: true,
  sessionAxisMarkets: { ...DEFAULT_SESSION_AXIS_MARKETS },
  macroEventsOn: true,
  keyLevelsOn: true,
  candleClusterOn: true,
  candleClusterLevels: 10,
  lowerTfZoomOn: true,
  lowerTfZoomTf: 'auto',
  higherTfCandleOn: true,
  higherTfCandleTf: 'auto',
  quickTradeOn: true,
  quickTradeLotMult: 1,
  quickTradeLotMode: 'mult',
  quickTradeDefaultLot: 0.001,
  quickTradeLeverage: 150,
  quickTradeMarginMode: 'ISOLATED',
  quickTradeShowPnl: true,
  quickTradeSlPct: 1.5,
  quickTradeTpPct: 3.0,
  quickTradeSlTpOn: true,
  openingRangeOn: false,
  cleanChart: true,
  liveImbalanceOn: false,
  recentTradesOn: false,
  whaleTrackingOn: false,
  layoutMode: '1x1',
  controlGroups: { ...DEFAULT_CONTROL_GROUPS },
  showGroupNames: true,
  autoHideControls2s: false,
  hoverRevealControls: false,
  volumeUnderlayOn: true,
  quickTfBar: true,
  chartTz: 'Asia/Kolkata',
};

function readPrefs(): Record<string, unknown> {
  const x = readStorageJson<unknown>(PREFS_KEY, {});
  return x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
}

function readSessions(): SessionDef[] {
  return getSavedSessions(DEFAULT_SESSIONS);
}

function readMultiSlots(): MultiChartSlot[] {
  const raw = readStorageJson<unknown>(MULTI_SLOTS_KEY, null);
  if (Array.isArray(raw) && raw.length === 4) {
    return raw.map((x, idx) => ({
      id: typeof x?.id === 'string' ? x.id : `slot-${idx + 1}`,
      sym: typeof x?.sym === 'string' && x.sym ? x.sym : DEFAULT_MULTI_SLOTS[idx].sym,
      src: x?.src === 'yf' || x?.src === 'nse' ? x.src : 'bn',
      tf: typeof x?.tf === 'string' && x.tf ? x.tf : DEFAULT_MULTI_SLOTS[idx].tf,
      dataSource: x?.dataSource === 'fut' ? 'fut' : 'spot',
    }));
  }
  return DEFAULT_MULTI_SLOTS.map((s) => ({ ...s }));
}

function playAlertBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    o.connect(g);
    g.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.26);
    setTimeout(() => ctx.close().catch(() => undefined), 350);
  } catch {
    // ignore
  }
}

const CHART_VIEWS = new Set<ViewId>(['chart', 'nseDaily', 'yahooDaily', 'nseHist']);

export default function App() {
  const [snapshot, setSnapshot] = useState<SnapshotState>({
    rows: [],
    at: 0,
    meta: null,
    error: '',
    loading: true,
  });
  return (
    <GoogleSheetsProvider snapshotRows={snapshot.rows}>
      <AppInner snapshot={snapshot} setSnapshot={setSnapshot} />
    </GoogleSheetsProvider>
  );
}

function AppInner({
  snapshot,
  setSnapshot,
}: {
  snapshot: SnapshotState;
  setSnapshot: React.Dispatch<React.SetStateAction<SnapshotState>>;
}) {
  const initialPrefs = useMemo(() => readPrefs(), []);

  const [theme, setTheme] = useState<'slate' | 'paper'>(() =>
    readStorageString(THEME_KEY, 'slate') === 'paper' ? 'paper' : 'slate'
  );

  const [nav, setNav] = useState<NavGroupId>('crypto');
  const [page, setPage] = useState<ViewId>('chart');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [railExpanded, setRailExpanded] = useState<boolean>(
    () => readStorageString('cd-rail-expanded-v1', '0') === '1'
  );
  const handleToggleRail = useCallback(() => {
    setRailExpanded((prev) => {
      const next = !prev;
      writeStorageString('cd-rail-expanded-v1', next ? '1' : '0');
      return next;
    });
  }, []);
  const {
    hasPendingPush,
    diffSummary,
    config: sheetConfig,
    needsAuth: sheetNeedsAuth,
    requestPushNow,
    setActivePage,
  } = useGoogleSheets();

  useEffect(() => {
    setActivePage(page);
  }, [page, setActivePage]);

  // Per-section remembered symbols & last views
  const [symByMode, setSymByMode] = useState<Record<SymbolMode, { sym: string; src: SymbolSource }>>({
    crypto: {
      sym: String(initialPrefs.symCrypto || 'BTCUSDT'),
      src: 'bn',
    },
    yf: {
      sym: String(initialPrefs.symYf || '^NSEI'),
      src: 'yf',
    },
    nse: {
      sym: String(initialPrefs.symNse || 'RELIANCE'),
      src: 'nse',
    },
  });

  const [lastViewByNav, setLastViewByNav] = useState<Record<NavGroupId, ViewId>>({
    tv: 'tvMarket',
    crypto: 'chart',
    nseIdx: 'indianIndices',
    nseStk: 'yahooDaily',
    screener: 'screener',
    tools: 'portfolio',
  });

  // Current chart active symbol / source
  const [cryptoTf, setCryptoTf] = useState<string>(() =>
    typeof initialPrefs.tfCrypto === 'string' && TFS.includes(initialPrefs.tfCrypto as (typeof TFS)[number])
      ? initialPrefs.tfCrypto
      : DEFAULT_CRYPTO_TF
  );
  const [sym, setSym] = useState<string>(String(initialPrefs.symCrypto || 'BTCUSDT'));
  const [src, setSrc] = useState<SymbolSource>('bn');
  const [tf, setTf] = useState<string>(() =>
    typeof initialPrefs.tfCrypto === 'string' && TFS.includes(initialPrefs.tfCrypto as (typeof TFS)[number])
      ? initialPrefs.tfCrypto
      : DEFAULT_CRYPTO_TF
  );
  const [dataSource, setDataSource] = useState<'spot' | 'fut'>(
    initialPrefs.dataSource === 'fut' ? 'fut' : 'spot'
  );

  // Deribit option chain active underlying
  const [optUnderlying, setOptUnderlying] = useState<'BTC' | 'ETH' | string>('BTC');

  // Virtual Trade Simulator prefill symbol & optional chart levels
  const [simInitialTarget, setSimInitialTarget] = useState<SimPrefillTarget | null>(null);

  // Active coin focused on the dedicated Individual Coin Analysis page
  const [analysisSym, setAnalysisSym] = useState<string>(() => {
    const cur = String(initialPrefs.symCrypto || 'BTCUSDT');
    return cur.toUpperCase().endsWith('USDT') ? cur.toUpperCase() : 'BTCUSDT';
  });

  // Chart settings & sessions — always load cleanly with zero indicators & zero analysis enabled
  const [settings, setSettings] = useState<ChartSettingsState>(() => ({
    ...DEFAULT_SETTINGS,
    ctype: (initialPrefs.ctype as ChartSettingsState['ctype']) || 'candle',
    chartTz:
      initialPrefs.chartTz === 'UTC' ||
      initialPrefs.chartTz === 'America/New_York' ||
      initialPrefs.chartTz === 'local'
        ? (initialPrefs.chartTz as ChartTimezone)
        : 'Asia/Kolkata',
    majorVolHideText: Boolean(initialPrefs.majorVolHideText),
    minScore: Number.isFinite(Number(initialPrefs.minScore)) ? Number(initialPrefs.minScore) : 40,
    vpRange:
      initialPrefs.vpRange === 'recent100' || initialPrefs.vpRange === 'all'
        ? initialPrefs.vpRange
        : 'visible',
    vpStyle: initialPrefs.vpStyle === 'delta' ? 'delta' : 'va',
    layoutMode:
      initialPrefs.layoutMode === '2x1' || initialPrefs.layoutMode === '2x2'
        ? (initialPrefs.layoutMode as ChartLayoutMode)
        : '1x1',
    sessionAxisOn: initialPrefs.sessionAxisOn === false ? false : true,
    sessionAxisLinesOn: initialPrefs.sessionAxisLinesOn === false ? false : true,
    sessionAxisMarkets:
      initialPrefs.sessionAxisMarkets && typeof initialPrefs.sessionAxisMarkets === 'object'
        ? {
            ...DEFAULT_SESSION_AXIS_MARKETS,
            ...(initialPrefs.sessionAxisMarkets as Partial<Record<GlobalSessionId, boolean>>),
          }
        : { ...DEFAULT_SESSION_AXIS_MARKETS },
    macroEventsOn: initialPrefs.macroEventsOn === false ? false : true,
    keyLevelsOn: initialPrefs.keyLevelsOn === false ? false : true,
    candleClusterOn: initialPrefs.candleClusterOn === false ? false : true,
    candleClusterLevels: typeof initialPrefs.candleClusterLevels === 'number' ? initialPrefs.candleClusterLevels : 10,
    lowerTfZoomOn: initialPrefs.lowerTfZoomOn === false ? false : true,
    lowerTfZoomTf: typeof initialPrefs.lowerTfZoomTf === 'string' && initialPrefs.lowerTfZoomTf ? initialPrefs.lowerTfZoomTf : 'auto',
    higherTfCandleOn: initialPrefs.higherTfCandleOn === false ? false : true,
    higherTfCandleTf: typeof initialPrefs.higherTfCandleTf === 'string' && initialPrefs.higherTfCandleTf ? initialPrefs.higherTfCandleTf : 'auto',
    quickTradeOn: initialPrefs.quickTradeOn === false ? false : true,
    quickTradeLotMult:
      Number.isFinite(Number(initialPrefs.quickTradeLotMult)) && Number(initialPrefs.quickTradeLotMult) >= 0.1
        ? Number(initialPrefs.quickTradeLotMult)
        : 1,
    quickTradeLotMode: initialPrefs.quickTradeLotMode === 'fixed' ? 'fixed' : 'mult',
    quickTradeDefaultLot:
      Number.isFinite(Number(initialPrefs.quickTradeDefaultLot)) && Number(initialPrefs.quickTradeDefaultLot) > 0
        ? Number(initialPrefs.quickTradeDefaultLot)
        : 0.001,
    quickTradeLeverage:
      Number.isFinite(Number(initialPrefs.quickTradeLeverage)) && Number(initialPrefs.quickTradeLeverage) >= 1
        ? Math.min(1000, Number(initialPrefs.quickTradeLeverage))
        : 150,
    quickTradeMarginMode: initialPrefs.quickTradeMarginMode === 'CROSS' ? 'CROSS' : 'ISOLATED',
    quickTradeShowPnl: initialPrefs.quickTradeShowPnl === false ? false : true,
    quickTradeSlPct:
      Number.isFinite(Number(initialPrefs.quickTradeSlPct)) && Number(initialPrefs.quickTradeSlPct) > 0
        ? Number(initialPrefs.quickTradeSlPct)
        : 1.5,
    quickTradeTpPct:
      Number.isFinite(Number(initialPrefs.quickTradeTpPct)) && Number(initialPrefs.quickTradeTpPct) > 0
        ? Number(initialPrefs.quickTradeTpPct)
        : 3.0,
    quickTradeSlTpOn: initialPrefs.quickTradeSlTpOn === false ? false : true,
    dayLevelsOn: initialPrefs.dayLevelsOn === false ? false : true,
    refLevelsHidden: Boolean(initialPrefs.refLevelsHidden),
    todayOpenLevelsOn: Boolean(initialPrefs.todayOpenLevelsOn),
    weekLevelsOn: Boolean(initialPrefs.weekLevelsOn),
    monthLevelsOn: Boolean(initialPrefs.monthLevelsOn),
    htfCandleLevelsOn: Boolean(initialPrefs.htfCandleLevelsOn),
    htfCandleTf: typeof initialPrefs.htfCandleTf === 'string' && initialPrefs.htfCandleTf ? initialPrefs.htfCandleTf : 'auto',
    prevDayLevelsOn: Boolean(initialPrefs.prevDayLevelsOn),
    prevWeekLevelsOn: Boolean(initialPrefs.prevWeekLevelsOn),
    prevMonthLevelsOn: Boolean(initialPrefs.prevMonthLevelsOn),
    prevHtfLevelsOn: Boolean(initialPrefs.prevHtfLevelsOn),
    refOffscreenBadgesOn: initialPrefs.refOffscreenBadgesOn === false ? false : true,
    refMidZoneOn: initialPrefs.refMidZoneOn === false ? false : true,
    refPctAndBiasOn: initialPrefs.refPctAndBiasOn === false ? false : true,
    controlGroups:
      initialPrefs.controlGroups && typeof initialPrefs.controlGroups === 'object'
        ? {
            ...DEFAULT_CONTROL_GROUPS,
            ...(initialPrefs.controlGroups as Partial<Record<ChartControlGroupId, boolean>>),
          }
        : { ...DEFAULT_CONTROL_GROUPS },
    showGroupNames: initialPrefs.showGroupNames === false ? false : true,
    autoHideControls2s: Boolean(initialPrefs.autoHideControls2s),
    hoverRevealControls: Boolean(initialPrefs.hoverRevealControls),
    volumeUnderlayOn: initialPrefs.volumeUnderlayOn === false ? false : true,
    quickTfBar: initialPrefs.quickTfBar === false ? false : true,
  }));
  const [sessions, setSessions] = useState<SessionDef[]>(readSessions);
  const [multiSlots, setMultiSlots] = useState<MultiChartSlot[]>(readMultiSlots);

  // Primary OHLCV series + loading / WS state
  const [candles, setCandles] = useState<Candle[]>([]);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState('');
  const [selectedBarIdx, setSelectedBarIdx] = useState<number | null>(null);
  const [selectedMajorLevelId, setSelectedMajorLevelId] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'error' | 'idle'>('idle');
  const [wsLabel, setWsLabel] = useState('Idle');
  const lastMessageAtRef = useRef<number>(Date.now());

  const [groupedBook, setGroupedBook] = useState<OrderBookGrouped | null>(null);
  const [chartWhalePrints, setChartWhalePrints] = useState<WhalePrintPoint[]>([]);

  // Strictly manual NSE history state
  const [nseRange, setNseRange] = useState<NseRangeConfig>(() => nseDefault('EQ'));
  const [nsePending, setNsePending] = useState(false);
  const [nseLoadingMsg, setNseLoadingMsg] = useState('');
  const [nseRows, setNseRows] = useState<Candle[]>([]);
  const [nseExtra, setNseExtra] = useState<string[]>([]);
  const [nseErr, setNseErr] = useState('');

  // Dynamic Binance pairs + cached NSE constituents for Header Picker
  const [dynamicBinanceSyms, setDynamicBinanceSyms] = useState<
    Map<string, { base: string; n: string; kind: 'spot' | 'fut' }>
  >(() => new Map());
  const [cachedNseSymbols, setCachedNseSymbols] = useState<{ sym: string; name: string }[]>([]);

  const [alertsOpen, setAlertsOpen] = useState(false);
  const [soundMuted, setSoundMuted] = useState<boolean>(() => isGlobalSoundMuted());
  const [alertSound, setAlertSound] = useState<boolean>(() =>
    isGlobalSoundMuted() ? false : Boolean(initialPrefs.alertSound ?? true)
  );
  const lastMacroSigRef = useRef<Set<string>>(new Set());

  const { simAlerts, toggleSimAlert, deleteSimAlert, addSimAlert } = useAppData();

  const [cmdOpen, setCmdOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);

  const [customPresets, setCustomPresets] = useState<WorkspacePreset[]>(() => {
    const saved = readStorageJson<unknown>(WORKSPACE_PRESETS_KEY, []);
    return Array.isArray(saved) ? (saved as WorkspacePreset[]) : [];
  });
  const allPresets = useMemo(
    () => [...customPresets, ...STARTER_WORKSPACE_PRESETS],
    [customPresets]
  );

  const [notifications, setNotifications] = useState<UnifiedNotification[]>(() => {
    const saved = readStorageJson<unknown>(NOTIFICATIONS_KEY, []);
    return Array.isArray(saved) ? (saved as UnifiedNotification[]) : [];
  });

  useEffect(() => {
    writeStorageJson(NOTIFICATIONS_KEY, notifications.slice(0, 60));
  }, [notifications]);

  const appendNotification = useCallback(
    (
      category: UnifiedNotification['category'],
      message: string,
      symbol?: string,
      source?: SymbolSource
    ) => {
      setNotifications((prev) => [
        {
          id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          category,
          message,
          symbol,
          source,
          atMs: Date.now(),
          read: false,
        },
        ...prev.slice(0, 59),
      ]);
    },
    []
  );

  const toggleGlobalMute = useCallback(() => {
    setSoundMuted((prev) => {
      const next = !prev;
      setGlobalSoundMuted(next);
      setAlertSound(!next);
      return next;
    });
  }, []);

  // Toast queue
  const [toasts, setToasts] = useState<{ id: number; msg: string }[]>([]);
  const toastIdRef = useRef(0);
  const chartRef = useRef<ChartHandle>(null);
  const multiChartRef = useRef<MultiChartGridHandle>(null);

  const handleWhalePrintsChange = useCallback((prints: WhalePrintPoint[]) => {
    setChartWhalePrints((prev) => {
      if (
        prev.length === prints.length &&
        (prev.length === 0 ||
          (prev[0].id === prints[0].id && prev[prev.length - 1].id === prints[prints.length - 1].id))
      ) {
        return prev;
      }
      return prints;
    });
  }, []);

  const pushToast = useCallback(
    (msg: string) => {
      const id = ++toastIdRef.current;
      setToasts((prev) => [...prev.slice(-3), { id, msg }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3800);

      const low = msg.toLowerCase();
      if (low.startsWith('price alert:')) {
        appendNotification('price', msg);
      } else if (low.includes('breakout') || low.includes('crossed')) {
        appendNotification('breakout', msg);
        if (alertSoundRef.current && !isGlobalSoundMuted()) {
          playAlertBeep();
        }
      } else if (
        low.startsWith('auto-closed') ||
        low.startsWith('filled ') ||
        low.startsWith('tp1 ') ||
        low.startsWith('scaled out') ||
        low.startsWith('placed ') ||
        low.startsWith('executed ')
      ) {
        appendNotification('simulator', msg);
      }
    },
    [appendNotification]
  );

  // Theme class sync (useLayoutEffect ensures DOM classes update before child chart effects read CSS variables)
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'slate');
    document.documentElement.setAttribute('data-theme', theme);
    writeStorageString(THEME_KEY, theme);
  }, [theme]);

  // Keep Crypto base timeframe synced whenever user picks a Binance timeframe
  useEffect(() => {
    if (src === 'bn' && TFS.includes(tf as (typeof TFS)[number]) && tf !== cryptoTf) {
      setCryptoTf(tf);
    }
  }, [src, tf, cryptoTf]);

  // Persist user preferences (debounced so rapid UI toggles never stall main thread)
  useEffect(() => {
    const timer = setTimeout(() => {
      writeStorageJson(PREFS_KEY, {
        symCrypto: symByMode.crypto.sym,
        symYf: symByMode.yf.sym,
        symNse: symByMode.nse.sym,
        tf,
        tfCrypto: cryptoTf,
        dataSource,
        ctype: settings.ctype,
        pane: settings.pane,
        panes: settings.panes,
        ema: settings.ema,
        ema9_200: settings.ema9_200,
        bbOn: settings.bbOn,
        showSMA: settings.showSMA,
        showHMA: settings.showHMA,
        showVWMA: settings.showVWMA,
        showVWAP: settings.showVWAP,
        showVwapBands: settings.showVwapBands,
        showPSAR: settings.showPSAR,
        showPivots: settings.showPivots,
        showIchi: settings.showIchi,
        showST: settings.showST,
        showKC: settings.showKC,
        showDC: settings.showDC,
        swOn: settings.swOn,
        chartPatternsOn: settings.chartPatternsOn,
        keyOnly: settings.keyOnly,
        minScore: settings.minScore,
        patternLabelsOn: settings.patternLabelsOn,
        patternGroups: settings.patternGroups,
        srOn: settings.srOn,
        majorVolLevelsOn: settings.majorVolLevelsOn,
        majorVolHideText: settings.majorVolHideText,
        vpOn: settings.vpOn,
        vpRange: settings.vpRange,
        vpStyle: settings.vpStyle,
        rngOn: settings.rngOn,
        smcOn: settings.smcOn,
        projOn: settings.projOn,
        sessionOn: settings.sessionOn,
        sessionAxisOn: settings.sessionAxisOn,
        sessionAxisLinesOn: settings.sessionAxisLinesOn,
        sessionAxisMarkets: settings.sessionAxisMarkets,
        macroEventsOn: settings.macroEventsOn,
        keyLevelsOn: settings.keyLevelsOn,
        candleClusterOn: settings.candleClusterOn,
        candleClusterLevels: settings.candleClusterLevels,
        lowerTfZoomOn: settings.lowerTfZoomOn,
        lowerTfZoomTf: settings.lowerTfZoomTf,
        higherTfCandleOn: settings.higherTfCandleOn,
        higherTfCandleTf: settings.higherTfCandleTf,
        quickTradeOn: settings.quickTradeOn,
        quickTradeLotMult: settings.quickTradeLotMult,
        quickTradeLotMode: settings.quickTradeLotMode,
        quickTradeDefaultLot: settings.quickTradeDefaultLot,
        quickTradeLeverage: settings.quickTradeLeverage,
        quickTradeMarginMode: settings.quickTradeMarginMode,
        quickTradeShowPnl: settings.quickTradeShowPnl,
        quickTradeSlPct: settings.quickTradeSlPct,
        quickTradeTpPct: settings.quickTradeTpPct,
        quickTradeSlTpOn: settings.quickTradeSlTpOn,
        dayLevelsOn: settings.dayLevelsOn,
        refLevelsHidden: settings.refLevelsHidden,
        todayOpenLevelsOn: settings.todayOpenLevelsOn,
        weekLevelsOn: settings.weekLevelsOn,
        monthLevelsOn: settings.monthLevelsOn,
        htfCandleLevelsOn: settings.htfCandleLevelsOn,
        htfCandleTf: settings.htfCandleTf,
        prevDayLevelsOn: settings.prevDayLevelsOn,
        prevWeekLevelsOn: settings.prevWeekLevelsOn,
        prevMonthLevelsOn: settings.prevMonthLevelsOn,
        prevHtfLevelsOn: settings.prevHtfLevelsOn,
        refOffscreenBadgesOn: settings.refOffscreenBadgesOn,
        refMidZoneOn: settings.refMidZoneOn,
        refPctAndBiasOn: settings.refPctAndBiasOn,
        openingRangeOn: settings.openingRangeOn,
        cleanChart: settings.cleanChart,
        liveImbalanceOn: settings.liveImbalanceOn,
        recentTradesOn: settings.recentTradesOn,
        whaleTrackingOn: settings.whaleTrackingOn,
        layoutMode: settings.layoutMode,
        controlGroups: settings.controlGroups,
        showGroupNames: settings.showGroupNames,
        autoHideControls2s: settings.autoHideControls2s,
        hoverRevealControls: settings.hoverRevealControls,
        volumeUnderlayOn: settings.volumeUnderlayOn,
        quickTfBar: settings.quickTfBar,
        chartTz: settings.chartTz,
        alertSound,
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [symByMode, tf, cryptoTf, dataSource, settings, alertSound]);

  const [catalogRequested, setCatalogRequested] = useState(false);

  // Defer loading full Binance spot + futures exchangeInfo catalog until idle or Header search focus
  useEffect(() => {
    let alive = true;
    let started = false;
    const loadCatalog = async (mkt: 'spot' | 'fut') => {
      try {
        const info = await binanceRest<{
          symbols?: { symbol: string; quoteAsset: string; baseAsset: string; status: string; contractType?: string }[];
        }>(mkt, '/exchangeInfo');
        if (!alive || !Array.isArray(info?.symbols)) return;
        setDynamicBinanceSyms((prev) => {
          const next = new Map(prev);
          for (const s of info.symbols!) {
            if (s.quoteAsset !== 'USDT' || s.status !== 'TRADING') continue;
            if (mkt === 'fut' && s.contractType !== 'PERPETUAL' && s.contractType !== 'TRADIFI_PERPETUAL') continue;
            if (!next.has(s.symbol)) {
              next.set(s.symbol, { base: s.baseAsset, n: '', kind: mkt });
            }
          }
          return next;
        });
      } catch {
        // optional enhancement
      }
    };

    const run = () => {
      if (!alive || started) return;
      started = true;
      loadCatalog('spot');
      loadCatalog('fut');
    };

    if (catalogRequested) {
      run();
      return () => {
        alive = false;
      };
    }

    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback;
    const cancelRic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
    if (typeof ric === 'function') {
      const idleId = ric(run, { timeout: 3500 });
      return () => {
        alive = false;
        cancelRic?.(idleId);
      };
    }
    const timer = setTimeout(run, 2500);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [catalogRequested]);

  // Derive active SymbolMode for Header search picker
  const mode: SymbolMode = useMemo(() => {
    if (nav === 'nseStk') return page === 'yahooDaily' ? 'yf' : 'nse';
    if (nav === 'nseIdx') return 'nse';
    return 'crypto';
  }, [nav, page]);

  const isDailyChartPage = page === 'nseDaily' || page === 'yahooDaily' || page === 'nseHist';
  const showMainChart = page === 'chart' || isDailyChartPage;
  const hasChartControls = page === 'chart' || isDailyChartPage;
  const [chartControlsOpen, setChartControlsOpen] = useState(true);
  const [toolbarMenuOpen, setToolbarMenuOpen] = useState(false);
  const [chartFullscreen, setChartFullscreen] = useState(false);
  const [scoreGuideOpen, setScoreGuideOpen] = useState(false);

  // Zero-Leakage Bar Replay state (slicing candles strictly upstream of indicators, patterns, SMC & forecast)
  const [replayCount, setReplayCount] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<number>(2);
  const [replayPickMode, setReplayPickMode] = useState(false);

  useEffect(() => {
    setReplayCount(null);
    setReplayPlaying(false);
    setReplayPickMode(false);
  }, [sym, src, tf, dataSource]);

  useEffect(() => {
    if (!replayPlaying || replayCount == null) return;
    const ms = Math.max(120, Math.round(900 / Math.max(1, replaySpeed)));
    const id = setInterval(() => {
      setReplayCount((prev) => {
        if (prev == null) return null;
        if (prev >= candles.length) {
          setReplayPlaying(false);
          return candles.length;
        }
        const next = Math.min(candles.length, prev + 1);
        if (next >= candles.length) setReplayPlaying(false);
        return next;
      });
    }, ms);
    return () => clearInterval(id);
  }, [replayPlaying, replayCount, replaySpeed, candles.length]);

  const effectiveCandles = useMemo(() => {
    if (replayCount == null || !candles.length) return candles;
    const minBars = Math.min(20, candles.length);
    return candles.slice(0, clamp(replayCount, minBars, candles.length));
  }, [candles, replayCount]);

  const activeSelectedBarIdx = useMemo(
    () =>
      selectedBarIdx != null && selectedBarIdx >= 0 && selectedBarIdx < effectiveCandles.length
        ? selectedBarIdx
        : null,
    [selectedBarIdx, effectiveCandles.length]
  );

  // Throttle heavy 500-bar analytics & forecast panels (~2.5s intra-bar, immediate on structural/bar changes)
  // so 20ms WebSocket price ticks paint the live candle, chart price pill & header price without main-thread lag.
  const analysisSnapRef = useRef<{ symKey: string; candles: Candle[]; at: number }>({
    symKey: '',
    candles: [],
    at: 0,
  });
  const [, setAnalysisTick] = useState(0);
  const analysisTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const curSymKey = `${sym}|${src}|${tf}|${replayCount ?? 'live'}`;
  const prevAnalysisSnap = analysisSnapRef.current;
  const curLastBar = effectiveCandles.length ? effectiveCandles[effectiveCandles.length - 1] : null;
  const prevLastBar = prevAnalysisSnap.candles.length
    ? prevAnalysisSnap.candles[prevAnalysisSnap.candles.length - 1]
    : null;
  const mustSyncAnalysisNow =
    prevAnalysisSnap.symKey !== curSymKey ||
    prevAnalysisSnap.candles.length !== effectiveCandles.length ||
    (effectiveCandles.length > 0 && prevAnalysisSnap.candles[0]?.t !== effectiveCandles[0].t) ||
    (curLastBar && prevLastBar
      ? curLastBar.t !== prevLastBar.t || curLastBar.closed !== prevLastBar.closed
      : curLastBar !== prevLastBar) ||
    Date.now() - prevAnalysisSnap.at >= 2500;
  if (mustSyncAnalysisNow) {
    analysisSnapRef.current = { symKey: curSymKey, candles: effectiveCandles, at: Date.now() };
  }
  const analysisCandles = analysisSnapRef.current.candles;

  useEffect(() => {
    if (mustSyncAnalysisNow) {
      if (analysisTimerRef.current) {
        clearTimeout(analysisTimerRef.current);
        analysisTimerRef.current = null;
      }
      return;
    }
    if (!analysisTimerRef.current) {
      const wait = Math.max(100, 2500 - (Date.now() - analysisSnapRef.current.at));
      analysisTimerRef.current = setTimeout(() => {
        analysisTimerRef.current = null;
        setAnalysisTick((t) => (t + 1) & 0x3fffffff);
      }, wait);
    }
  }, [effectiveCandles, curSymKey, mustSyncAnalysisNow]);

  useEffect(() => {
    return () => {
      if (analysisTimerRef.current) clearTimeout(analysisTimerRef.current);
    };
  }, []);

  // Derived technical analysis & indicators (computed from analysisCandles to keep live ticks lag-free)
  const needHa = showMainChart && settings.ctype === 'ha';
  const needBb = showMainChart && settings.bbOn && !settings.cleanChart;
  const haCandles = useMemo(
    () => (needHa ? heikin(analysisCandles) : []),
    [analysisCandles, needHa]
  );
  const bb = useMemo(
    () => (needBb && analysisCandles.length ? boll(analysisCandles, 20, 2) : null),
    [analysisCandles, needBb]
  );
  const res = useMemo(
    () => (showMainChart && analysisCandles.length ? analyze(analysisCandles) : null),
    [analysisCandles, showMainChart]
  );
  const ev = useMemo(
    () =>
      showMainChart && analysisCandles.length && res
        ? evaluate(analysisCandles, res, settings.patternCats)
        : null,
    [analysisCandles, res, settings.patternCats, showMainChart]
  );
  const ind = useMemo(
    () => (showMainChart && analysisCandles.length && res ? indicators(analysisCandles, res) : null),
    [analysisCandles, res, showMainChart]
  );
  const priceInd = useMemo(
    () =>
      showMainChart && analysisCandles.length && res
        ? priceIndicators(analysisCandles, res)
        : null,
    [analysisCandles, res, showMainChart]
  );
  const smc = useMemo(
    () => (showMainChart && analysisCandles.length && res ? smcAnalyze(analysisCandles, res) : null),
    [analysisCandles, res, showMainChart]
  );
  const extraStats = useMemo(
    () => (showMainChart && analysisCandles.length ? computeExtraStats(analysisCandles) : null),
    [analysisCandles, showMainChart]
  );
  const majorLevels = useMemo(
    () =>
      showMainChart && analysisCandles.length
        ? analyzeMajorVolatilityLevels(analysisCandles, res, extraStats, smc)
        : null,
    [analysisCandles, res, extraStats, smc, showMainChart]
  );

  // Compute macro radar signals from snapshot
  const macroResult = useMemo(
    () => computeMacroAlerts(snapshot.rows, snapshot.at),
    [snapshot.rows, snapshot.at]
  );
  const snapshotStale = snapshot.at ? Date.now() - snapshot.at > 45000 : true;

  // Beep & log if a new macro alert appears
  useEffect(() => {
    const titles = new Set(macroResult.signals.map((s) => `${s.kind}:${s.title}`));
    const newlyTriggered =
      lastMacroSigRef.current.size > 0
        ? macroResult.signals.filter((s) => !lastMacroSigRef.current.has(`${s.kind}:${s.title}`))
        : [];
    lastMacroSigRef.current = titles;
    if (newlyTriggered.length > 0) {
      newlyTriggered.forEach((s) => appendNotification('macro', `${s.title} — ${s.detail}`));
      if (alertSound && !soundMuted) {
        playAlertBeep();
      }
    }
  }, [macroResult.signals, alertSound, soundMuted, appendNotification]);

  // Strictly manual NSE history loader
  const triggerNseLoad = useCallback(
    async (targetSym?: string, targetTf?: string, targetRange?: NseRangeConfig, force = false) => {
      const s = (targetSym || sym).replace(/\.NS$/i, '').toUpperCase();
      const useTf = NSE_TFS.includes((targetTf || tf) as (typeof NSE_TFS)[number])
        ? targetTf || tf
        : '1d';
      const useRange = targetRange || nseRange;
      setNseLoadingMsg('Loading…');
      setChartLoading(true);
      setChartError('');
      setNseErr('');
      setWsStatus('connecting');
      setWsLabel('NSE · Fetching');
      try {
        const result = await fetchNseKlines(s, useTf, useRange, force, (msg) => setNseLoadingMsg(msg));
        setCandles(result.candles);
        setNseRows(result.dailyRows);
        setNseExtra(result.extra);
        setNsePending(false);
        setNseLoadingMsg('');
        setSelectedBarIdx(null);
        setWsStatus('live');
        setWsLabel(`NSE ${useRange.series} · ${result.candles.length} bars`);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        setChartError(msg);
        setNseErr(msg);
        setNseLoadingMsg('');
        setWsStatus('error');
        setWsLabel('NSE · Error');
      } finally {
        setChartLoading(false);
      }
    },
    [sym, tf, nseRange]
  );

  // Main feed loader + real-time combined WebSocket (@kline + @aggTrade + @bookTicker) for Binance charts & all Crypto tabs
  const isCryptoFeedActive = src === 'bn' && (nav === 'crypto' || CHART_VIEWS.has(page));
  const isYahooDailyActive = src === 'yf' && page === 'yahooDaily';

  const activeFeedKeyRef = useRef('');
  const lastFastCandleDeltaAtRef = useRef(0);
  const pageRef = useRef(page);
  pageRef.current = page;
  const lastBackgroundCandleCommitRef = useRef(0);

  useEffect(() => {
    if (!isCryptoFeedActive && !isYahooDailyActive) {
      if (src === 'nse') {
        // Keep last loaded NSE status without auto-fetching
        setWsStatus((prev) => (prev === 'connecting' ? 'idle' : prev));
      }
      return;
    }

    let alive = true;
    let stopWs: (() => void) | null = null;
    let stopMini: (() => void) | null = null;
    let yfTimer: ReturnType<typeof setInterval> | null = null;

    // Validate timeframe for Yahoo
    let activeTf = tf;
    if (src === 'yf' && !NORMAL_TFS.includes(tf as (typeof NORMAL_TFS)[number])) {
      activeTf = '1d';
      setTf('1d');
    }

    const feedKey = `${sym}|${src}|${activeTf}`;
    if (activeFeedKeyRef.current !== feedKey) {
      activeFeedKeyRef.current = feedKey;
      setCandles([]);
      setSelectedBarIdx(null);
    }

    const loadInitial = async () => {
      setChartLoading(true);
      setChartError('');
      setWsStatus('connecting');
      setWsLabel(src === 'yf' ? 'Yahoo · Loading' : 'WS · Connecting');
      try {
        if (src === 'yf') {
          const data = await loadKlines(sym, activeTf, 500, 'yf');
          if (!alive) return;
          lastMessageAtRef.current = Date.now();
          setCandles(data);
          setSelectedBarIdx(null);
          setChartLoading(false);
          setWsStatus('live');
          setWsLabel('0s');
          yfTimer = setInterval(async () => {
            if (document.hidden || !alive) return;
            try {
              const fresh = await loadKlines(sym, activeTf, 500, 'yf');
              if (alive && fresh.length) {
                lastMessageAtRef.current = Date.now();
                setCandles(fresh);
              }
            } catch {
              // keep existing candles on background refresh failure
            }
          }, 60000);
        } else {
          const picked = await fetchFastestBinanceKlines(sym, activeTf, 500);
          if (!alive) return;
          const now = Date.now();
          const tfMs = binanceTfToMs(activeTf);
          const cleanSym = sym.trim().toUpperCase();
          lastMessageAtRef.current = now;
          lastFastCandleDeltaAtRef.current = 0;
          setDataSource(picked.market);
          setCandles(picked.candles);
          setSelectedBarIdx(null);
          setChartLoading(false);

          stopWs = subscribeFastBinanceCandles(
            {
              symbol: sym,
              tf: activeTf,
              market: picked.market,
              throttleMs: 65,
            },
            {
              onHeartbeat: (ts) => {
                if (!alive) return;
                lastMessageAtRef.current = ts;
              },
              onStatus: (st) => {
                if (!alive) return;
                setWsStatus(st);
                if (st === 'live') {
                  lastMessageAtRef.current = Date.now();
                  setWsLabel('0s');
                } else if (st === 'error') {
                  setWsLabel('WS failed');
                } else {
                  setWsLabel('Reconnecting…');
                }
              },
              onDelta: (delta) => {
                if (!alive || document.hidden) return;
                const nowMs = Date.now();
                lastFastCandleDeltaAtRef.current = nowMs;
                const onChartView = CHART_VIEWS.has(pageRef.current);
                if (!onChartView && !delta.kline?.closed && nowMs - lastBackgroundCandleCommitRef.current < 800) {
                  return;
                }
                lastBackgroundCandleCommitRef.current = nowMs;
                setCandles((prev) => applyFastCandleDelta(prev, delta, 500, tfMs));
              },
            }
          );

          // Mirror LiveTicker's real-time !miniTicker@arr stream onto the active crypto chart
          // whenever the single-pair stream is quiet or lagging, so chart & moving bar stay locked.
          stopMini = subscribeMiniTickers((snap) => {
            if (!alive || document.hidden) return;
            const entry =
              snap.get(cleanSym, picked.market) ||
              snap.get(cleanSym, picked.market === 'spot' ? 'fut' : 'spot');
            if (!entry || !Number.isFinite(entry.price) || entry.price <= 0) return;
            const tsNow = Date.now();
            if (tsNow - lastFastCandleDeltaAtRef.current < 350) return;
            const onChartView = CHART_VIEWS.has(pageRef.current);
            if (!onChartView && tsNow - lastBackgroundCandleCommitRef.current < 800) return;
            lastBackgroundCandleCommitRef.current = tsNow;
            setCandles((prev) => {
              if (!prev.length) return prev;
              const next = applyFastCandleDelta(
                prev,
                { kline: null, tradePrice: entry.price, tradeTime: entry.eventTime || tsNow },
                500,
                tfMs
              );
              if (next !== prev) {
                lastMessageAtRef.current = tsNow;
              }
              return next;
            });
          });
        }
      } catch (e: unknown) {
        if (!alive) return;
        setChartLoading(false);
        setChartError(e instanceof Error ? e.message : String(e));
        setWsStatus('error');
        setWsLabel('Feed error');
      }
    };

    loadInitial();

    return () => {
      alive = false;
      if (yfTimer) clearInterval(yfTimer);
      stopWs?.();
      stopMini?.();
    };
  }, [sym, src, tf, isCryptoFeedActive, isYahooDailyActive]);

  // Sync live open-market TradingView quotes from LiveTicker onto active Yahoo chart
  useEffect(() => {
    if (!isYahooDailyActive || src !== 'yf' || !snapshot.rows.length) return;
    const spec = TV_MONITORED_TICKERS.find((s) => s.chartSrc === 'yf' && s.chartSym === sym);
    if (!spec || !getTickerMarketStatus(spec).isOpen) return;
    const row = snapshot.rows.find((r) => r.symbol === sym);
    const livePrice = Number(row?.price);
    if (!Number.isFinite(livePrice) || livePrice <= 0) return;
    setCandles((prev) => {
      if (!prev.length) return prev;
      const last = prev[prev.length - 1];
      if (Math.abs(livePrice - last.c) / Math.max(1e-9, last.c) <= 1e-6) return prev;
      return applyFastCandleDelta(prev, {
        kline: null,
        tradePrice: livePrice,
        tradeTime: snapshot.at || Date.now(),
      });
    });
  }, [snapshot.rows, snapshot.at, sym, src, isYahooDailyActive]);

  // Select navigation group or view
  const handleSelectNav = useCallback(
    (nextNav: NavGroupId, nextView?: ViewId) => {
      const grp = NAV_GROUPS.find((g) => g.id === nextNav);
      const targetView = nextView || lastViewByNav[nextNav] || grp?.views[0] || 'chart';
      setNav(nextNav);
      setPage(targetView);
      setLastViewByNav((prev) => ({ ...prev, [nextNav]: targetView }));

      if (nextNav === 'crypto') {
        const cur = symByMode.crypto;
        setSym(cur.sym);
        setSrc('bn');
        setTf(TFS.includes(cryptoTf as (typeof TFS)[number]) ? cryptoTf : DEFAULT_CRYPTO_TF);
      } else if (nextNav === 'nseStk') {
        const isCurrentEquityYf =
          src === 'yf' && sym && !sym.startsWith('^') && !/=(F|X)$/i.test(sym);
        if (targetView === 'yahooDaily') {
          if (nav === 'nseStk' && src === 'nse' && sym) {
            const yfNext = sym.endsWith('.NS') ? sym : `${sym.replace(/\.NS$/i, '').toUpperCase()}.NS`;
            setSym(yfNext);
            setSrc('yf');
            setSymByMode((prev) => ({ ...prev, yf: { sym: yfNext, src: 'yf' } }));
          } else {
            const cur = symByMode.yf;
            setSym(cur.sym);
            setSrc('yf');
          }
          if (!['1m', '5m', '15m', '1h'].includes(tf)) setTf('15m');
        } else {
          if (nav === 'nseStk' && isCurrentEquityYf) {
            if (/\.NS$/i.test(sym)) {
              const baseNse = sym.replace(/\.NS$/i, '').toUpperCase();
              setSym(baseNse);
              setSrc('nse');
              setSymByMode((prev) => ({ ...prev, nse: { sym: baseNse, src: 'nse' } }));
            } else {
              setSym(sym);
              setSrc('yf');
            }
          } else {
            const cur = symByMode.nse;
            setSym(cur.sym);
            setSrc('nse');
          }
          if (!NSE_TFS.includes(tf as (typeof NSE_TFS)[number])) setTf('1d');
          // Do NOT auto-fetch NSE endpoints on tab/section navigation!
          setNsePending(true);
        }
      } else if (targetView === 'nseDaily') {
        const cur = symByMode.nse;
        setSym(cur.sym);
        setSrc('nse');
        if (!NSE_TFS.includes(tf as (typeof NSE_TFS)[number])) setTf('1d');
        setNsePending(true);
      }
    },
    [lastViewByNav, nav, src, sym, symByMode, tf, cryptoTf]
  );

  // Select symbol from Header Picker, LiveTicker, Binance Table, or Screener
  const handleSelectSymbol = useCallback(
    (rawSym: string, nextSrc: SymbolSource, explicitMkt?: 'spot' | 'fut', explicitTf?: string) => {
      const clean =
        nextSrc === 'nse' ? rawSym.replace(/\.NS$/i, '').toUpperCase() : rawSym.trim();
      setSym(clean);
      setSrc(nextSrc);
      setSelectedBarIdx(null);

      if (nextSrc === 'bn') {
        const asset = ASSETS.find((a) => a.s === clean);
        const mkt = explicitMkt || asset?.m || dataSource;
        if (mkt !== dataSource) setDataSource(mkt);
        setSymByMode((prev) => ({ ...prev, crypto: { sym: clean, src: 'bn' } }));
        if (clean.toUpperCase().endsWith('USDT')) setAnalysisSym(clean.toUpperCase());
        if (explicitTf && TFS.includes(explicitTf as (typeof TFS)[number])) {
          setTf(explicitTf);
        } else if (src !== 'bn') {
          setTf(TFS.includes(cryptoTf as (typeof TFS)[number]) ? cryptoTf : DEFAULT_CRYPTO_TF);
        }
        if (nav !== 'crypto') {
          setNav('crypto');
          setPage('chart');
          setLastViewByNav((p) => ({ ...p, crypto: 'chart' }));
        } else if (
          page === 'tvMarket' ||
          page === 'aiCryptoScanner' ||
          page === 'breakoutScanner' ||
          page === 'breakoutDesk' ||
          page === 'cryptoScanners'
        ) {
          setPage('chart');
        }
      } else if (nextSrc === 'yf') {
        setSymByMode((prev) => ({ ...prev, yf: { sym: clean, src: 'yf' } }));
        if (!['1m', '5m', '15m', '1h'].includes(tf)) setTf('15m');
        setNav('nseStk');
        setPage('yahooDaily');
        setLastViewByNav((p) => ({ ...p, nseStk: 'yahooDaily' }));
      } else {
        setSymByMode((prev) => ({ ...prev, nse: { sym: clean, src: 'nse' } }));
        if (!NSE_TFS.includes(tf as (typeof NSE_TFS)[number])) setTf('1d');
        if (nav !== 'nseIdx' && nav !== 'nseStk') {
          setNav('nseStk');
          setPage('nseHist');
        }
        // User explicitly picked a specific NSE stock -> load its NSE EOD series now
        setNsePending(false);
        triggerNseLoad(clean, '1d', nseRange, false);
      }
    },
    [dataSource, nav, page, src, tf, cryptoTf, nseRange, triggerNseLoad]
  );

  // Reset selected Major Level when symbol/timeframe changes
  useEffect(() => {
    setSelectedMajorLevelId(null);
  }, [sym, src, tf]);

  // Live price ticker in browser tab title (throttled to avoid Chromium tab-title IPC overhead on 20ms ticks)
  const lastTitleAtRef = useRef(0);
  const lastTitleSymRef = useRef('');
  useEffect(() => {
    if (candles.length > 0 && sym) {
      const now = Date.now();
      if (lastTitleSymRef.current === sym && now - lastTitleAtRef.current < 500) return;
      lastTitleSymRef.current = sym;
      lastTitleAtRef.current = now;
      const first = candles[0];
      const last = candles[candles.length - 1];
      const pct = first.o > 0 ? ((last.c - first.o) / first.o) * 100 : 0;
      const sign = pct >= 0 ? '+' : '';
      document.title = `${sym} ${fp(last.c)} (${sign}${pct.toFixed(2)}%) · TrackerDesk`;
    } else {
      lastTitleSymRef.current = '';
      document.title = 'TrackerDesk — Crypto, NSE & Global Market Scanner';
    }
  }, [candles, sym]);

  const alertSoundRef = useRef(alertSound);
  alertSoundRef.current = alertSound;
  const handleUpdateSettings = useCallback((patch: Partial<ChartSettingsState>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);
  const handleToggleTheme = useCallback(() => {
    setTheme((t) => (t === 'slate' ? 'paper' : 'slate'));
  }, []);
  const handleOpenNav = useCallback(() => setDrawerOpen(true), []);
  const handleCloseNav = useCallback(() => setDrawerOpen(false), []);
  const handleOpenSearch = useCallback(() => setCatalogRequested(true), []);
  const handleToggleChartControls = useCallback(() => setChartControlsOpen((v) => !v), []);
  const handleSelectView = useCallback(
    (vid: ViewId) => handleSelectNav(nav, vid),
    [handleSelectNav, nav]
  );
  const handleOpenMacroAlerts = useCallback(() => {
    setCmdOpen(false);
    setPresetsOpen(false);
    setNotifOpen((x) => !x);
  }, []);
  const handleSavePreset = useCallback(
    (name: string, description: string) => {
      const nextPreset: WorkspacePreset = {
        id: `preset-${Date.now()}`,
        name,
        description: description || undefined,
        nav,
        page,
        sym,
        src,
        tf,
        dataSource,
        layoutMode: settings.layoutMode,
        cleanChart: settings.cleanChart,
        overlays: {
          ema: settings.ema,
          ema9_200: settings.ema9_200,
          bbOn: settings.bbOn,
          showVWAP: settings.showVWAP,
          showST: settings.showST,
          smcOn: settings.smcOn,
          srOn: settings.srOn,
          vpOn: settings.vpOn,
          majorVolLevelsOn: settings.majorVolLevelsOn,
          liveImbalanceOn: settings.liveImbalanceOn,
          recentTradesOn: settings.recentTradesOn,
          whaleTrackingOn: settings.whaleTrackingOn,
        },
        multiSlots: settings.layoutMode !== '1x1' ? multiSlots : undefined,
        createdAtMs: Date.now(),
      };
      setCustomPresets((prev) => {
        const next = [nextPreset, ...prev];
        writeStorageJson(WORKSPACE_PRESETS_KEY, next);
        return next;
      });
      pushToast(`Saved workspace preset "${name}".`);
    },
    [nav, page, sym, src, tf, dataSource, settings, multiSlots, pushToast]
  );

  const handleApplyPreset = useCallback(
    (preset: WorkspacePreset) => {
      setNav(preset.nav);
      setPage(preset.page);
      setLastViewByNav((prev) => ({ ...prev, [preset.nav]: preset.page }));
      setSym(preset.sym);
      setSrc(preset.src);
      setTf(preset.tf);
      setDataSource(preset.dataSource);
      if (preset.multiSlots?.length === 4) {
        setMultiSlots(preset.multiSlots);
        writeStorageJson(MULTI_SLOTS_KEY, preset.multiSlots);
      }
      setSettings((prev) => ({
        ...prev,
        layoutMode: preset.layoutMode,
        cleanChart: preset.cleanChart,
        ema: Boolean(preset.overlays?.ema),
        ema9_200: Boolean(preset.overlays?.ema9_200),
        bbOn: Boolean(preset.overlays?.bbOn),
        showVWAP: Boolean(preset.overlays?.showVWAP),
        showST: Boolean(preset.overlays?.showST),
        smcOn: Boolean(preset.overlays?.smcOn),
        srOn: Boolean(preset.overlays?.srOn),
        vpOn: Boolean(preset.overlays?.vpOn),
        majorVolLevelsOn: Boolean(preset.overlays?.majorVolLevelsOn),
        liveImbalanceOn: Boolean(preset.overlays?.liveImbalanceOn),
        recentTradesOn: Boolean(preset.overlays?.recentTradesOn),
        whaleTrackingOn: Boolean(preset.overlays?.whaleTrackingOn),
      }));
      pushToast(`Loaded workspace "${preset.name}".`);
    },
    [pushToast]
  );

  const handleDeletePreset = useCallback(
    (id: string) => {
      setCustomPresets((prev) => {
        const next = prev.filter((p) => p.id !== id);
        writeStorageJson(WORKSPACE_PRESETS_KEY, next);
        return next;
      });
      pushToast('Removed workspace preset.');
    },
    [pushToast]
  );

  const handleOpenGoogleSheets = useCallback(
    () => handleSelectNav('tools', 'googleSheets'),
    [handleSelectNav]
  );
  const handleHeaderSelectSymbol = useCallback(
    (s: string, nextSrc: SymbolSource) => handleSelectSymbol(s, nextSrc),
    [handleSelectSymbol]
  );
  const handleChangeTf = useCallback((nextTf: string) => setTf(nextTf), []);
  const handleFocusSignal = useCallback((idx: number) => {
    setSelectedBarIdx(idx);
    chartRef.current?.focusIdx(idx);
  }, []);
  const handleLiveTickerSelect = useCallback(
    (s: string, nextSrc: SymbolSource) => handleSelectSymbol(s, nextSrc),
    [handleSelectSymbol]
  );
  const handleLiveBreakoutAlert = useCallback(
    (msg: string) => {
      pushToast(msg);
      if (alertSoundRef.current && !isGlobalSoundMuted()) playAlertBeep();
    },
    [pushToast]
  );

  // Global keyboard shortcuts (Cmd/Ctrl+K anywhere; single-key chart controls outside inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCatalogRequested(true);
        setNotifOpen(false);
        setPresetsOpen(false);
        setCmdOpen((prev) => !prev);
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === '/') {
        const searchEl = document.querySelector<HTMLInputElement>('[data-global-search="true"]');
        if (searchEl) {
          e.preventDefault();
          searchEl.focus();
          searchEl.select();
        }
        return;
      }

      if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (settings.layoutMode !== '1x1') {
          multiChartRef.current?.toggleFullscreen();
        } else {
          chartRef.current?.toggleFullscreen();
        }
        return;
      }

      if (!CHART_VIEWS.has(page)) return;

      switch (e.key) {
        case 'ArrowLeft':
          e.preventDefault();
          chartRef.current?.panByFraction(-0.18);
          break;
        case 'ArrowRight':
          e.preventDefault();
          chartRef.current?.panByFraction(0.18);
          break;
        case '+':
        case '=':
          e.preventDefault();
          chartRef.current?.zoomByFactor(0.8);
          break;
        case '-':
          e.preventDefault();
          chartRef.current?.zoomByFactor(1.25);
          break;
        case '0':
          e.preventDefault();
          chartRef.current?.fitAll();
          break;
        case 'r':
        case 'R':
          e.preventDefault();
          chartRef.current?.resetView();
          break;
        case 'l':
        case 'L':
          e.preventDefault();
          setTheme((t) => (t === 'slate' ? 'paper' : 'slate'));
          break;
        case 'a':
        case 'A':
          e.preventDefault();
          setSettings((s) => ({ ...s, cleanChart: !s.cleanChart }));
          break;
        case '4':
          e.preventDefault();
          setSettings((s) => {
            const nextOn = s.cleanChart ? true : !s.majorVolLevelsOn;
            return { ...s, cleanChart: false, majorVolLevelsOn: nextOn };
          });
          break;
        case 'm':
        case 'M':
          e.preventDefault();
          setSettings((s) => ({
            ...s,
            cleanChart: false,
            majorVolLevelsOn: true,
            majorVolHideText: !s.majorVolHideText,
          }));
          break;
        case 's':
        case 'S':
          e.preventDefault();
          setSettings((s) => ({ ...s, swOn: !s.swOn }));
          break;
        case 'k':
        case 'K':
          e.preventDefault();
          setSettings((s) => ({ ...s, keyOnly: !s.keyOnly }));
          break;
        case 'h':
        case 'H':
          e.preventDefault();
          setChartControlsOpen((v) => !v);
          break;
        case '1':
        case '2':
        case '3':
        case '5':
        case '6': {
          const valid = (src === 'nse' ? NSE_TFS : src === 'yf' ? NORMAL_TFS : TFS) as readonly string[];
          const mapKey: Record<string, string> = {
            '1': '5m',
            '2': '15m',
            '3': '1h',
            '5': valid.includes('4h') ? '4h' : '1d',
            '6': valid.includes('1d') ? '1d' : valid[valid.length - 1] || '1d',
          };
          const nextTf = mapKey[e.key];
          if (nextTf && valid.includes(nextTf)) {
            e.preventDefault();
            setTf(nextTf);
          }
          break;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [page, src, settings.layoutMode]);

  const chartSheetTables = useMemo<PageSheetTable[]>(() => {
    if (!CHART_VIEWS.has(page)) return [];
    const tables: PageSheetTable[] = [];
    const recent = analysisCandles.slice(-250);
    tables.push({
      tabName: page === 'nseDaily' ? 'NSE Daily Chart' : page === 'yahooDaily' ? 'Yahoo Daily Chart' : 'Crypto Chart',
      description: `${sym} (${src.toUpperCase()} · ${tf}) recent OHLCV candles`,
      headers: ['Symbol', 'Source', 'Timeframe', 'Timestamp_ISO', 'Open', 'High', 'Low', 'Close', 'Volume', 'Closed'],
      rows: recent.map((c) => [
        sym,
        src,
        tf,
        new Date(c.t).toISOString(),
        c.o,
        c.h,
        c.l,
        c.c,
        c.v,
        c.closed !== false ? 'Yes' : 'No',
      ]),
    });
    if (majorLevels?.levels?.length) {
      tables.push({
        tabName: 'Chart - Major Levels',
        description: `Detected major volatility & volume levels for ${sym} (${tf})`,
        headers: ['Symbol', 'Timeframe', 'Side', 'Price', 'Touches', 'DistPct', 'LiquidityState', 'BreakoutProbPct', 'StrengthScore', 'Label'],
        rows: majorLevels.levels.slice(0, 120).map((lv) => [
          sym,
          tf,
          lv.side,
          lv.price,
          lv.touches,
          Number.isFinite(lv.distPct) ? Number(lv.distPct.toFixed(2)) : '',
          lv.liqState,
          lv.breakoutProbPct,
          lv.strengthScore,
          lv.chartLabel || lv.shortLabel,
        ]),
      });
    }
    return tables;
  }, [page, analysisCandles, majorLevels, sym, src, tf]);

  usePublishPageSheet(page, chartSheetTables);

  return (
      <div className="min-h-screen flex flex-col bg-[var(--page)] text-[var(--text)]">
      {/* Sticky Header */}
      <Header
        nav={nav}
        page={page}
        sym={sym}
        src={src}
        tf={tf}
        dataSource={dataSource}
        mode={mode}
        symKind={mode}
        candles={candles}
        wsStatus={wsStatus}
        wsLabel={wsLabel}
        lastMessageAtRef={lastMessageAtRef}
        theme={theme}
        macroAlertCount={macroResult.signals.length}
        notificationCount={notifications.filter((n) => !n.read).length}
        soundMuted={soundMuted}
        sheetHasPending={hasPendingPush}
        hasChartControls={hasChartControls}
        chartControlsOpen={chartControlsOpen}
        onToggleChartControls={handleToggleChartControls}
        dynamicBinanceSyms={dynamicBinanceSyms}
        cachedNseSymbols={cachedNseSymbols}
        onToggleTheme={handleToggleTheme}
        onOpenNav={handleOpenNav}
        onOpenSearch={handleOpenSearch}
        onOpenCommandPalette={() => {
          setCatalogRequested(true);
          setNotifOpen(false);
          setPresetsOpen(false);
          setCmdOpen(true);
        }}
        onOpenWorkspacePresets={() => {
          setCmdOpen(false);
          setNotifOpen(false);
          setPresetsOpen(true);
        }}
        onSelectSymbol={handleHeaderSelectSymbol}
        onSelectView={handleSelectView}
        onOpenMacroAlerts={handleOpenMacroAlerts}
        onOpenGoogleSheets={handleOpenGoogleSheets}
        onToast={pushToast}
      />

      {/* Left Navigation Drawer */}
      <NavigationDrawer
        open={drawerOpen}
        nav={nav}
        page={page}
        onClose={handleCloseNav}
        onSelect={handleSelectNav}
      />

      {/* Global Command Palette (Ctrl/Cmd + K) */}
      <CommandPaletteModal
        open={cmdOpen}
        sym={sym}
        src={src}
        currentPrice={candles.length ? candles[candles.length - 1].c : null}
        theme={theme}
        soundMuted={soundMuted}
        cleanChart={settings.cleanChart}
        dynamicBinanceSyms={dynamicBinanceSyms}
        cachedNseSymbols={cachedNseSymbols}
        presets={allPresets}
        onClose={() => setCmdOpen(false)}
        onSelectSymbol={(s, nextSrc) => handleSelectSymbol(s, nextSrc)}
        onSelectNav={(nextNav, nextView) => handleSelectNav(nextNav, nextView)}
        onApplyPreset={handleApplyPreset}
        onOpenPresetsModal={() => setPresetsOpen(true)}
        onOpenNotifications={() => setNotifOpen(true)}
        onSimulateCurrent={() => {
          setSimInitialTarget({
            sym,
            src,
            entryPrice: candles.length ? candles[candles.length - 1].c : undefined,
          });
          handleSelectNav('tools', 'simulator');
        }}
        onQuickPriceAlert={async () => {
          const lastP = candles.length ? candles[candles.length - 1].c : null;
          if (lastP && lastP > 0) {
            const target = Number((lastP * 1.01).toFixed(lastP >= 100 ? 2 : 4));
            await addSimAlert({
              symbol: sym.toUpperCase(),
              source: src,
              targetPrice: target,
              direction: 'ABOVE',
              label: 'Cmd+K +1%',
              sound: true,
            });
            pushToast(`Armed price alert on ${sym} ≥ ${target}`);
          } else {
            handleSelectNav('tools', 'simulator');
          }
        }}
        onToggleTheme={handleToggleTheme}
        onToggleSoundMute={toggleGlobalMute}
        onToggleCleanChart={() => setSettings((s) => ({ ...s, cleanChart: !s.cleanChart }))}
        onResetChartView={() =>
          settings.layoutMode !== '1x1'
            ? multiChartRef.current?.resetView()
            : chartRef.current?.resetView()
        }
        onExportChartPng={() =>
          settings.layoutMode !== '1x1'
            ? pushToast('Switch to 1×1 layout to export a PNG snapshot.')
            : chartRef.current?.exportPng()
        }
      />

      {/* Unified Alert & Notification Center */}
      <NotificationCenterPopover
        open={notifOpen}
        notifications={notifications}
        macroSignals={macroResult.signals}
        armedAlerts={simAlerts}
        soundMuted={soundMuted}
        onClose={() => setNotifOpen(false)}
        onToggleSoundMute={toggleGlobalMute}
        onMarkAllRead={() =>
          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
        }
        onClearHistory={() => setNotifications([])}
        onToggleArmedAlert={toggleSimAlert}
        onDeleteArmedAlert={deleteSimAlert}
        onSelectSymbol={(s, nextSrc) => handleSelectSymbol(s, nextSrc)}
        onOpenMacroRadar={() => {
          setNav('tv');
          setPage('tvMarket');
          setAlertsOpen(true);
        }}
        onOpenSimAlerts={() => {
          setSimInitialTarget({ sym, src });
          handleSelectNav('tools', 'simulator');
        }}
      />

      {/* Workspace Presets Switcher & Snapshot Saver */}
      <WorkspacePresetsModal
        open={presetsOpen}
        presets={allPresets}
        currentSummary={`${VIEW_LABELS[page] || page} · ${sym} · ${tf} · ${settings.layoutMode}`}
        onClose={() => setPresetsOpen(false)}
        onSaveCurrent={handleSavePreset}
        onApplyPreset={handleApplyPreset}
        onDeletePreset={handleDeletePreset}
      />



      {/* Workspace Canvas: Desktop Collapsible Rail + Main Viewport */}
      <div className="flex-1 flex min-w-0">
        <WorkspaceSidebar
          nav={nav}
          page={page}
          expanded={railExpanded}
          sym={sym}
          src={src}
          tf={tf}
          snapshotRows={snapshot.rows}
          onToggleExpand={handleToggleRail}
          onSelect={handleSelectNav}
          onSelectSymbol={handleHeaderSelectSymbol}
        />

      {/* Main Content */}
      <main
        className={
          showMainChart
            ? 'flex-1 min-w-0 max-w-full w-full mx-auto px-1.5 sm:px-3 py-1.5 sm:py-2 space-y-2'
            : 'flex-1 min-w-0 max-w-[1600px] w-full mx-auto px-2 sm:px-5 py-2.5 sm:py-4 space-y-3 sm:space-y-4'
        }
      >
        <Suspense fallback={<ViewFallback />}>
        {/* A · TradingView Market Scanner + Selected Index Heatmap + Macro Radar */}
        {page === 'tvMarket' && (
          <TvMarketView
            theme={theme}
            macroSignals={macroResult.signals}
            snapshotStale={snapshotStale}
            snapshotAt={snapshot.at}
            snapshotError={snapshot.error}
            alertSound={alertSound}
            alertsOpen={alertsOpen}
            onToggleAlertsOpen={() => setAlertsOpen((x) => !x)}
            onToggleAlertSound={setAlertSound}
            onSelectSymbol={(s, nextSrc) => handleSelectSymbol(s, nextSrc)}
            onSimulateSymbol={(s, nextSrc) => {
              setSimInitialTarget({ sym: s, src: nextSrc });
              handleSelectNav('tools', 'simulator');
            }}
            onOpenMultiChart={(slots) => {
              const padded = [...slots, ...DEFAULT_MULTI_SLOTS].slice(0, 4).map((x, idx) => ({
                ...x,
                id: `slot-${idx + 1}`,
              }));
              setMultiSlots(padded);
              writeStorageJson(MULTI_SLOTS_KEY, padded);
              setSettings((prev) => ({ ...prev, layoutMode: '2x2' }));
              setNav('crypto');
              setPage('chart');
              pushToast('Loaded top 4 movers into 2×2 synchronized chart grid.');
            }}
            onToast={pushToast}
          />
        )}

        {/* A · Focused Market News Wire */}
        {page === 'marketNews' && (
          <MarketNewsView
            onSelectSymbol={(s, nextSrc) => handleSelectSymbol(s, nextSrc)}
          />
        )}

        {/* A · Real Forex Factory Economic Calendar & Events */}
        {page === 'forexCalendar' && (
          <ForexCalendarView
            onSelectSymbol={(s, nextSrc) => handleSelectSymbol(s, nextSrc)}
          />
        )}

        {/* A · India Macro Lens & Inter-Market Price Relationships */}
        {page === 'macroRelations' && (
          <MacroRelationsView
            theme={theme}
            activeSym={sym}
            activeSrc={src}
            snapshotRows={snapshot.rows}
            onSelectSymbol={(s, nextSrc) => handleSelectSymbol(s, nextSrc)}
          />
        )}

        {/* Compact Stocks Suite Header + Sub-tabs for Yahoo Daily */}
        {page === 'yahooDaily' && (
          <div className="td-card p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="font-mono text-xs uppercase tracking-wider text-slate-500 font-semibold">
                  Yahoo Stocks
                </span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400">
                  {sym || 'Selected Ticker'}
                </span>
                <span className="text-xs text-slate-400 font-mono">· {tf}</span>
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                Chart, Technicals &amp; Pattern Analysis
              </span>
            </div>

            <StockSuiteTabStrip
              page={page}
              onChangePage={(nextPage) => handleSelectNav('nseStk', nextPage)}
            />
          </div>
        )}

        {/* Compact Status Line for NSE Daily */}
        {page === 'nseDaily' && (
          <div className="flex items-center justify-end gap-2">
            <span className="text-xs text-slate-400 font-mono">
              {`NSE India · ${sym} · Chart & Technical Analysis`}
            </span>
          </div>
        )}

        {/* NSE Historical Date-Range Fetch Bar (only shown on NSE chart views) */}
        {hasChartControls && (src === 'nse' || page === 'nseDaily' || page === 'nseHist') && (
          <NseRangeBar
            src={src}
            sym={sym}
            nseRange={nseRange}
            nsePending={nsePending}
            nseLoadingMsg={nseLoadingMsg}
            onUpdateNseRange={(next, pending) => {
              setNseRange(next);
              setNsePending(pending);
            }}
            onTriggerNseLoad={() => triggerNseLoad(sym, tf, nseRange, true)}
          />
        )}

        {/* Interactive Chart (1x1 Single or 2x1 / 2x2 Synchronized Multi-Chart Grid) + Side Panels */}
        {showMainChart && (() => {
          const multiToolbarEl =
            hasChartControls && chartControlsOpen ? (
              <Toolbar
                src={src}
                sym={sym}
                tf={tf}
                dataSource={dataSource}
                settings={settings}
                sessions={sessions}
                candles={effectiveCandles}
                showNseBar={false}
                nseRange={nseRange}
                nsePending={nsePending}
                nseLoadingMsg={nseLoadingMsg}
                variant="bar"
                onChangeTf={(nextTf) => setTf(nextTf)}
                onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
                onUpdateSessions={(next) => {
                  setSessions(next);
                  writeStorageJson(SESSIONS_KEY, next);
                }}
                onUpdateNseRange={(next, pending) => {
                  setNseRange(next);
                  setNsePending(pending);
                }}
                onTriggerNseLoad={() => triggerNseLoad(sym, tf, nseRange, true)}
                onFitAll={() => multiChartRef.current?.fitAll()}
                onResetView={() => multiChartRef.current?.resetView()}
                onToggleFullscreen={() => multiChartRef.current?.toggleFullscreen()}
                onExportPng={() => pushToast('Switch to 1×1 layout to export a high-res PNG snapshot.')}
                isFullscreen={chartFullscreen}
                onMenuOpenChange={setToolbarMenuOpen}
              />
            ) : null;

          return (
          <>
            {settings.layoutMode !== '1x1' ? (
              <MultiChartGrid
                ref={multiChartRef}
                layoutMode={settings.layoutMode}
                slots={multiSlots}
                activeSym={sym}
                activeSrc={src}
                activeTf={tf}
                activeDataSource={dataSource}
                theme={theme}
                settings={settings}
                onUpdateSlots={(next) => {
                  setMultiSlots(next);
                  writeStorageJson(MULTI_SLOTS_KEY, next);
                }}
                onPromoteSlot={(slot) => {
                  setSettings((prev) => ({ ...prev, layoutMode: '1x1' }));
                  handleSelectSymbol(slot.sym, slot.src, slot.dataSource);
                  setTf(slot.tf);
                }}
                onExitMultiChart={() => setSettings((prev) => ({ ...prev, layoutMode: '1x1' }))}
                onFullscreenChange={setChartFullscreen}
                onToast={pushToast}
                toolbarNode={multiToolbarEl}
              />
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 items-start">
                <div className={`${settings.cleanChart ? 'lg:col-span-12' : 'lg:col-span-9'} min-w-0`}>
                  <ChartContainer
                    ref={chartRef}
                    onFullscreenChange={setChartFullscreen}
                    sym={sym}
                    src={src}
                    tf={tf}
                    dataSource={dataSource}
                    theme={theme}
                    candles={effectiveCandles}
                    totalCandlesCount={candles.length}
                    haCandles={haCandles}
                    bb={bb}
                    res={res}
                    ind={ind}
                    priceInd={priceInd}
                    smc={smc}
                    extraStats={extraStats}
                    majorLevels={majorLevels}
                    selectedMajorLevelId={selectedMajorLevelId}
                    groupedBook={groupedBook}
                    whalePrints={
                      !settings.cleanChart && settings.whaleTrackingOn && src === 'bn' && page === 'chart'
                        ? chartWhalePrints
                        : []
                    }
                    sessions={sessions}
                    settings={settings}
                    selectedBarIdx={activeSelectedBarIdx}
                    loading={chartLoading}
                    errorMsg={chartError}
                    replayCount={replayCount}
                    replayPlaying={replayPlaying}
                    replaySpeed={replaySpeed}
                    replayPickMode={replayPickMode}
                    onReplayStart={(startBars) => {
                      if (candles.length < 25) {
                        pushToast('Need at least 25 bars loaded to start Bar Replay.');
                        return;
                      }
                      const minB = Math.min(20, candles.length);
                      const initial = clamp(
                        startBars ?? Math.max(minB, candles.length - Math.min(60, Math.floor(candles.length * 0.25))),
                        minB,
                        candles.length - 1
                      );
                      setReplayPlaying(false);
                      setReplayPickMode(false);
                      setReplayCount(initial);
                    }}
                    onReplayStep={(delta) => {
                      setReplayPlaying(false);
                      setReplayCount((prev) => {
                        const base = prev ?? candles.length;
                        const minB = Math.min(20, candles.length);
                        return clamp(base + delta, minB, candles.length);
                      });
                    }}
                    onReplaySeek={(count) => {
                      setReplayPlaying(false);
                      const minB = Math.min(20, candles.length);
                      setReplayCount(clamp(count, minB, candles.length));
                    }}
                    onReplayTogglePlay={() => {
                      setReplayPickMode(false);
                      setReplayCount((prev) => {
                        if (prev == null) {
                          const minB = Math.min(20, candles.length);
                          return clamp(candles.length - 40, minB, candles.length - 1);
                        }
                        if (prev >= candles.length) {
                          const minB = Math.min(20, candles.length);
                          return clamp(candles.length - 40, minB, candles.length - 1);
                        }
                        return prev;
                      });
                      setReplayPlaying((p) => !p);
                    }}
                    onReplaySpeedChange={setReplaySpeed}
                    onReplayTogglePick={(next) => {
                      setReplayPlaying(false);
                      setReplayPickMode((prev) => (next !== undefined ? next : !prev));
                    }}
                    onReplayCutAt={(barCount) => {
                      const minB = Math.min(20, candles.length);
                      setReplayPlaying(false);
                      setReplayPickMode(false);
                      setReplayCount(clamp(barCount, minB, candles.length));
                      pushToast(`Replay cut at bar #${clamp(barCount, minB, candles.length)}/${candles.length}.`);
                    }}
                    onReplayExit={() => {
                      setReplayPlaying(false);
                      setReplayPickMode(false);
                      setReplayCount(null);
                    }}
                    onUpdateSettings={handleUpdateSettings}
                    onChangeTf={handleChangeTf}
                    onUpdateSessions={(next) => {
                      setSessions(next);
                      writeStorageJson(SESSIONS_KEY, next);
                    }}
                    onSimulateFromChart={(prefill) => {
                      setSimInitialTarget((prev) =>
                        prefill.mode === 'levels' &&
                        prev &&
                        prev.sym === prefill.sym &&
                        prev.src === prefill.src
                          ? { ...prev, ...prefill }
                          : prefill
                      );
                      handleSelectNav('tools', 'simulator');
                    }}
                    onToast={pushToast}
                    showChartControls={chartControlsOpen}
                    toolbarMenuOpen={toolbarMenuOpen}
                    onHideControls={() => setChartControlsOpen(false)}
                  />
                </div>
                {!settings.cleanChart && (
                  <div className="lg:col-span-3 min-w-0">
                    <ChartSidePanels
                      sym={sym}
                      src={src}
                      tf={tf}
                      dataSource={dataSource}
                      candles={analysisCandles}
                      res={res}
                      ev={ev}
                      smc={smc}
                      minScore={settings.minScore}
                      patternCats={settings.patternCats}
                      selectedBarIdx={activeSelectedBarIdx}
                      theme={theme}
                      onFocusSignal={handleFocusSignal}
                      onSelectTf={handleChangeTf}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Quantitative Price Forecast directly below chart */}
            <PriceForecastPanel
              sym={sym}
              tf={tf}
              candles={analysisCandles}
              res={res}
              ev={ev}
              ind={ind}
              priceInd={priceInd}
              smc={smc}
              extraStats={extraStats}
              majorLevels={majorLevels}
            />

            {!settings.cleanChart && page === 'chart' && src === 'bn' && (
              <CryptoFuturesPulseCard
                sym={sym}
                active={page === 'chart' && src === 'bn'}
                onToast={pushToast}
              />
            )}

            {!settings.cleanChart && page === 'chart' && src === 'bn' && (
              <LiveOrderFlowCharts
                sym={sym}
                src={src}
                market={dataSource}
                theme={theme}
                active={page === 'chart'}
                showImbalance={settings.liveImbalanceOn}
                showTradesAnalysis={settings.recentTradesOn}
                showWhaleRolling={settings.whaleTrackingOn}
                onWhalePrintsChange={handleWhalePrintsChange}
              />
            )}

            {!settings.cleanChart && showMainChart && (
              <AnalysisLowerPanels
                sym={sym}
                src={src}
                tf={tf}
                dataSource={dataSource}
                theme={theme}
                candles={analysisCandles}
                res={res}
                smc={smc}
                extraStats={extraStats}
                majorLevels={majorLevels}
                selectedLevelId={selectedMajorLevelId}
                onSelectLevelId={setSelectedMajorLevelId}
                majorVolLevelsOn={!settings.cleanChart && settings.majorVolLevelsOn}
                onToggleMajorVolLevels={(next) =>
                  setSettings((prev) => ({ ...prev, cleanChart: false, majorVolLevelsOn: next }))
                }
                minScore={settings.minScore}
                patternCats={settings.patternCats}
                onSelectTf={handleChangeTf}
                onFocusSignal={handleFocusSignal}
                onOpenSimulator={() => {
                  setSimInitialTarget({ sym, src });
                  handleSelectNav('tools', 'simulator');
                }}
                onToast={pushToast}
              />
            )}

            {/* Collapsible Score Guide (hidden by default at bottom of Chart tab) */}
            <section className="td-card overflow-hidden">
              <button
                type="button"
                onClick={() => setScoreGuideOpen((v) => !v)}
                aria-expanded={scoreGuideOpen}
                className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-900/60 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <BookOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Score Guide &amp; 54-Pattern Detection Reference
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400">
                  {scoreGuideOpen ? 'Hide' : 'Show'}
                  {scoreGuideOpen ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </span>
              </button>
              {scoreGuideOpen && (
                <div className="p-4 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <ScoreGuideView />
                </div>
              )}
            </section>
          </>
          );
        })()}

        {/* B · Unified Crypto Research, Liquidations, Opportunity Finder & Individual Analysis */}
        {(page === 'cryptoScanners' ||
          page === 'networkLiqTracker' ||
          page === 'opportunityFinder' ||
          page === 'coinAnalysis') && (
          <CryptoConsolidatedDashboardView
            theme={theme}
            initialTab={
              page === 'opportunityFinder'
                ? 'opportunity'
                : page === 'coinAnalysis'
                  ? 'individual'
                  : 'consolidated'
            }
            activeSym={page === 'coinAnalysis' ? analysisSym : sym}
            onSelectSymbol={(s, targetSrc, explicitTf, explicitMkt) => {
              handleSelectSymbol(s, targetSrc, explicitMkt, explicitTf);
              setPage('chart');
            }}
            onSimulateSymbol={(prefill) => {
              setSimInitialTarget(prefill);
              handleSelectNav('tools', 'simulator');
            }}
            onOpenIndividualPage={(s) => setAnalysisSym(s)}
            onToast={pushToast}
          />
        )}

        {/* B · Markets (Real Binance Order Book + Depth + Live Flow Charts + Trades & Whales) */}
        {page === 'markets' && (
          <CryptoMarketsView
            sym={sym}
            src={src}
            dataSource={dataSource}
            theme={theme}
            candles={candles}
            active={page === 'markets'}
            onGroupedChange={setGroupedBook}
            onSelectSymbol={(s, nextSrc) => handleSelectSymbol(s, nextSrc)}
            onOpenChart={(s, nextSrc) => {
              if (s && nextSrc) {
                handleSelectSymbol(s, nextSrc);
                if (nextSrc === 'bn') setPage('chart');
              } else {
                setPage('chart');
              }
            }}
          />
        )}

        {/* B · Coin Info, Business, Multi-Source Targets & Live ETF Rates/Performance */}
        {page === 'coinInfo' && (
          <CoinInfoTab
            sym={sym}
            src={src}
            lastPrice={candles.length ? candles[candles.length - 1].c : null}
            dataSource={dataSource}
            theme={theme}
            onSelectSymbol={(s, nextSrc) => handleSelectSymbol(s, nextSrc)}
            onOpenChart={(s, nextSrc) => {
              if (s && nextSrc) {
                handleSelectSymbol(s, nextSrc);
                if (nextSrc === 'bn') setPage('chart');
              } else {
                setPage('chart');
              }
            }}
            onToast={pushToast}
          />
        )}

        {/* B · Deribit Option Chain */}
        {page === 'options' && (
          <OptionChainView
            underlying={optUnderlying}
            onChangeUnderlying={setOptUnderlying}
            onToast={pushToast}
          />
        )}

        {/* B · Tick Analysis */}
        {page === 'ticks' && (
          <TickAnalysisView
            sym={sym}
            src={src}
            market={dataSource}
            active={page === 'ticks'}
            theme={theme}
          />
        )}

        {/* C · All NSE MarketAPI2 Tools & History */}
        {[
          'indianIndices',
          'nseBhavcopy',
          'nseCirculars',
          'stockRange',
          'indexRange',
          'fiiDii',
          'events',
          'volatility',
          'priceBands',
          'mostActive',
          'preopen',
          'indexHistory',
          'indexChain',
          'nseCons',
          'nseHist',
        ].includes(page) && (
          <NseSuiteView
            page={page}
            theme={theme}
            onOpenNseStock={(nseSym) => handleSelectSymbol(nseSym, 'nse')}
            onCacheConstituents={(items) =>
              setCachedNseSymbols((prev) => {
                const map = new Map<string, string>();
                prev.forEach((p) => map.set(p.sym, p.name));
                items.forEach((i) => map.set(i.sym, i.name));
                return [...map.entries()].map(([s, n]) => ({ sym: s, name: n }));
              })
            }
            onNavigate={(v) => setPage(v)}
            sym={sym}
            nseRange={nseRange}
            nseRows={nseRows}
            nseExtra={nseExtra}
            nseErr={nseErr}
          />
        )}

        {/* D · Yahoo Finance Fundamentals, Gemini & News Tools */}
        {['nseYfInfo', 'nseIncome', 'nseBalance', 'nseCashflow', 'nseActions', 'nseNews'].includes(
          page
        ) && (
          <NseYahooToolsPanel
            page={page}
            sym={sym}
            src={src}
            onChangePage={(nextPage) => handleSelectNav('nseStk', nextPage)}
          />
        )}

        {/* E · India Stock Screener */}
        {page === 'screener' && (
          <StockScreenerView
            onSelectSymbol={(s, targetSrc) => handleSelectSymbol(s, targetSrc || 'nse')}
            onSimulateSymbol={(prefill) => {
              setSimInitialTarget(prefill);
              handleSelectNav('tools', 'simulator');
            }}
            onToast={pushToast}
          />
        )}

        {/* F · Tools: Portfolio Tracker */}
        {page === 'portfolio' && (
          <PortfolioView
            snapshotRows={snapshot.rows}
            onSelectSymbol={(s, targetSrc) => handleSelectSymbol(s, targetSrc)}
            onSimulateSymbol={(s, targetSrc, prefill) => {
              setSimInitialTarget({ sym: s, src: targetSrc, ...prefill });
              handleSelectNav('tools', 'simulator');
            }}
            onOpenGoogleSheets={() => handleSelectNav('tools', 'googleSheets')}
            onToast={pushToast}
          />
        )}

        {/* F · Tools: Google Sheets Two-Way Sync */}
        {page === 'googleSheets' && (
          <GoogleSheetsSyncView
            snapshotRows={snapshot.rows}
            onSelectSymbol={(s, targetSrc) => handleSelectSymbol(s, targetSrc)}
            onSimulateSymbol={(s, targetSrc) => {
              setSimInitialTarget({ sym: s, src: targetSrc });
              handleSelectNav('tools', 'simulator');
            }}
            onToast={pushToast}
          />
        )}

        {/* F · Tools: Virtual Trade Simulator */}
        {page === 'simulator' && (
          <VirtualTradeSimulatorView
            snapshotRows={snapshot.rows}
            initialSymbol={simInitialTarget}
            onSelectSymbol={(s, targetSrc) => handleSelectSymbol(s, targetSrc)}
            onToast={pushToast}
          />
        )}

        {/* F · Tools: Correlation Matrix */}
        {page === 'correlationMatrix' && (
          <CorrelationMatrixView
            theme={theme}
            multiSlots={multiSlots}
            onSelectSymbol={(s, targetSrc) => handleSelectSymbol(s, targetSrc)}
            onToast={pushToast}
          />
        )}

        {/* F · Tools: Strategy & Grid Backtester */}
        {page === 'backtest' && (
          <StrategyBacktester
            activeSym={sym}
            activeSrc={src}
            activeMarket={dataSource}
            theme={theme}
            onSelectSymbol={handleSelectSymbol}
            onSimulateSymbol={(prefill) => {
              setSimInitialTarget(prefill);
              handleSelectNav('tools', 'simulator');
            }}
            onToast={pushToast}
          />
        )}

        {/* F · Tools: Calculators & Desk Utilities */}
        {page === 'toolsCalc' && (
          <TradingToolsView
            snapshotRows={snapshot.rows}
            activeSym={sym}
            activeSrc={src}
            activeMarket={dataSource}
            activeCandles={candles}
            theme={theme}
            onSelectSymbol={handleSelectSymbol}
            onSimulateSymbol={(prefill) => {
              setSimInitialTarget(prefill);
              handleSelectNav('tools', 'simulator');
            }}
            onToast={pushToast}
          />
        )}
        </Suspense>
      </main>
      </div>

      {/* Bottom Live Market Ticker + Global Price Alert Monitor */}
      <GlobalSimAlertWatcher snapshotRows={snapshot.rows} onToast={pushToast} />
      <LiveTicker
        onSnapshot={setSnapshot}
        onSelectSymbol={handleLiveTickerSelect}
        onBreakoutAlert={handleLiveBreakoutAlert}
        onOpenMacroRelations={() => handleSelectNav('tv', 'macroRelations')}
      />

      {/* Subtle Pending Google Sheets Push Pill */}
      {sheetConfig && !sheetNeedsAuth && hasPendingPush && page !== 'googleSheets' && (
        <div className="fixed bottom-9 left-4 z-40">
          <button
            type="button"
            onClick={requestPushNow}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-lg cursor-pointer"
          >
            <span>
              Push {diffSummary.totalChanges} change{diffSummary.totalChanges === 1 ? '' : 's'} to Google Sheet
            </span>
          </button>
        </div>
      )}

      {/* Subtle Toast Stack (replaces window.alert / native dialogs) */}
      {toasts.length > 0 && (
        <div className="fixed bottom-10 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="pointer-events-auto px-3.5 py-2.5 rounded-xl border border-[var(--line-strong)] bg-[var(--card)] shadow-xl text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-2"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
              <span>{t.msg}</span>
            </div>
          ))}
        </div>
      )}
      </div>
  );
}
