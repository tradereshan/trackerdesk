export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  closed: boolean;
  ds?: string;
  dq?: number;
  dp?: number;
  tr?: number;
  to?: number;
  vw?: number;
  pc?: number;
  lt?: number;
  h52?: number;
  l52?: number;
  chg?: number;
  extra?: Record<string, string | number | null>;
}

export interface Pattern {
  name: string;
  short: string;
  dir: number; // 1 = bull, -1 = bear, 0 = neutral
  w: number;
  k: string; // 'rev' | 'cont' | 'neu'
  s: number; // start index
  i: number; // end index
  score: number;
  why: {
    tr: number;
    size: number;
    vr: number;
    loc: string;
    rsi: number;
    br: number;
    abr: number;
    bm: number;
    sw: string;
  };
}

export interface Swing {
  i: number;
  type: 'H' | 'L';
  p: number;
  lab?: string;
}

export type PatternCategory =
  | 'candlestick'
  | 'reversal'
  | 'continuation'
  | 'breakout'
  | 'trendline'
  | 'harmonic'
  | 'volume';

export type CandlePatternGroupId =
  | 'doji'
  | 'hammer'
  | 'engulfing'
  | 'harami'
  | 'star'
  | 'marubozu'
  | 'otherCandle'
  | 'structure';

export interface AnalyzeResult {
  patterns: Pattern[];
  best: Map<number, Pattern>;
  byIdx: Map<number, Pattern[]>;
  atr: number[];
  rsi: number[];
  e20: number[];
  e50: number[];
  swings: Swing[];
  swH: (Swing | null)[];
  swL: (Swing | null)[];
  br: number[];
  avgBr: number[];
}

export interface EvalResult {
  pat: number;
  ind: number;
  comp: number;
  bu: number;
  be: number;
  rsi: number;
  verdict: string;
}

export interface SmcData {
  fvg: { i0: number; i: number; type: 'bull' | 'bear'; top: number; bot: number }[];
  ob: { i: number; type: 'bull' | 'bear'; top: number; bot: number }[];
  brk: { i: number; p: number; dir: 1 | -1; kind: 'BOS' | 'CHoCH' }[];
  sweeps: { i: number; type: 'high' | 'low'; p: number }[];
  mid: number | null;
  pos: number;
  trend: number;
}

export interface ExtraStats {
  n: number;
  above: { p: number; touch: number }[];
  below: { p: number; touch: number }[];
  last: number;
  vol: number[];
  lo: number;
  step: number;
  poc: number;
  L: number;
  R: number;
  pocP: number;
  vah: number;
  val: number;
  atr14: number;
  atrPct: number;
  avgRange: number;
  bw: number | null;
  pctl: number | null;
  bulls: number;
  bears: number;
  dojis: number;
  bodyPct: number;
  streak: number;
  streakDir: number;
  bars: { r: number; up: boolean; doji: boolean }[];
}

export type MajorLevelLiquidityState = 'untouched_breakout' | 'swept' | 'testing' | 'holding';

export interface MajorVolLevel {
  id: string;
  side: 'res' | 'sup';
  price: number;
  zoneLow: number;
  zoneHigh: number;
  touches: number;
  firstIdx: number;
  lastTouchIdx: number;
  distPct: number;
  distAtr: number;
  liqState: MajorLevelLiquidityState;
  liqUnsweptCount: number;
  liqSweptCount: number;
  reversalIdx: number | null;
  reversalPrice: number | null;
  pullbackPct: number | null;
  trendAligned: boolean;
  breakoutProbPct: number;
  strengthScore: number;
  chartLabel: string;
  shortLabel: string;
  rationale: string;
}

export interface MajorLevelAnalysisResult {
  n: number;
  lastPrice: number;
  atr14: number;
  atrPct: number;
  bbWidthPct: number | null;
  bbPercentile: number | null;
  volatilityRegime: 'Compressed (Squeeze)' | 'Normal' | 'Expanding (High Vol)';
  originalTrend: 1 | -1 | 0;
  trendStrength: 'Strong' | 'Moderate' | 'Weak / Choppy';
  trendReason: string;
  levels: MajorVolLevel[];
  topBreakoutCandidate: MajorVolLevel | null;
}

export interface LevelTargetScenario {
  side: 'LONG' | 'SHORT';
  stopLoss: number;
  target1: number;
  target2: number;
  rewardT1Usd: number;
  rewardT2Usd: number;
  netT1Usd: number;
  netT2Usd: number;
  rr1: number;
  rr2: number;
  moveT1Pct: number;
}

export interface LevelVirtualTradePlan {
  levelId: string;
  entryPrice: number;
  lotSize: number;
  brokerName: string;
  pointsPerDollarAt001: number;
  dollarPerPoint: number;
  effectiveQty: number;
  currency: 'USD' | 'INR';
  marginBlockedUsd: number;
  estChargesUsd: number;
  calculatedSlDist: number;
  calculatedRiskUsd: number;
  appliedSlDist: number;
  appliedRiskUsd: number;
  slMode: 'CAPPED_3USD' | 'CALCULATED';
  recommendedSide: 'LONG' | 'SHORT';
  above: LevelTargetScenario;
  below: LevelTargetScenario;
}

export interface OrderBookLevel {
  p: number;
  q: number;
}

export interface OrderBookRaw {
  bids: [number, number][];
  asks: [number, number][];
  lastUpdateId: number;
}

export interface OrderBookGrouped {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  maxBid: OrderBookLevel | null;
  maxAsk: OrderBookLevel | null;
}

export interface TickTrade {
  t: number;
  p: number;
  q: number;
  delta: number;
  dir: -1 | 0 | 1;
  buy: boolean;
}

export interface RecentTradeRow {
  ex: string;
  pair: string;
  id: number | string;
  t: number;
  p: number;
  q: number;
  buy: boolean;
}

export interface SessionDef {
  name: string;
  start: string;
  end: string;
}

export interface Asset {
  s: string;
  l: string;
  n: string;
  m?: 'spot' | 'fut';
  cat?: 'crypto' | 'metal' | 'crude';
  core?: boolean;
}

export type SymbolSource = 'bn' | 'yf' | 'nse';
export type SymbolMode = 'crypto' | 'yf' | 'nse';

export type NavGroupId = 'tv' | 'crypto' | 'nseIdx' | 'nseStk' | 'screener' | 'tools';

export type ViewId =
  | 'hfLive'
  | 'tvMarket'
  | 'marketNews'
  | 'forexCalendar'
  | 'macroRelations'
  | 'chart'
  | 'breakoutScanner'
  | 'breakoutDesk'
  | 'cryptoScanners'
  | 'markets'
  | 'coinInfo'
  | 'options'
  | 'ticks'
  | 'guide'
  | 'indianIndices'
  | 'nseDaily'
  | 'nseBhavcopy'
  | 'nseCirculars'
  | 'stockRange'
  | 'indexRange'
  | 'fiiDii'
  | 'events'
  | 'volatility'
  | 'priceBands'
  | 'mostActive'
  | 'preopen'
  | 'indexHistory'
  | 'indexChain'
  | 'nseCons'
  | 'yahooDaily'
  | 'nseHist'
  | 'nseYfInfo'
  | 'nseIncome'
  | 'nseBalance'
  | 'nseCashflow'
  | 'nseActions'
  | 'nseNews'
  | 'screener'
  | 'aiCryptoScanner'
  | 'portfolio'
  | 'simulator'
  | 'googleSheets'
  | 'toolsCalc'
  | 'backtest'
  | 'correlationMatrix'
  | 'networkLiqTracker'
  | 'coinAnalysis'
  | 'opportunityFinder';

export type ChartLayoutMode = '1x1' | '2x1' | '2x2';

export interface MultiChartSlot {
  id: string;
  sym: string;
  src: SymbolSource;
  tf: string;
  dataSource: 'spot' | 'fut';
}

export type CryptoSignalSide = 'LONG' | 'SHORT';
export type CryptoSignalTimeframe = '15m' | '1h' | '4h' | '1d';
export type CryptoSignalStatus = 'Active' | 'Near Entry' | 'Triggered' | 'Target 1 Hit';

export interface AiCryptoScanSignal {
  id: string;
  symbol: string;
  baseAsset: string;
  name: string;
  side: CryptoSignalSide;
  timeframe: CryptoSignalTimeframe;
  currentPrice: number;
  entryPrice: number;
  entryZone: [number, number];
  stopLoss: number;
  target1: number;
  target2: number;
  target3: number;
  riskRewardRatio: number;
  confidence: number;
  setupName: string;
  catalyst: string;
  reasoning: string;
  invalidation: string;
  status: CryptoSignalStatus;
  detectedAt: number;
  indicators: {
    rsi?: number;
    trend?: 'Bullish' | 'Bearish' | 'Neutral';
    volumeDelta?: string;
    support?: number;
    resistance?: number;
  };
}

export type ForexImpact = 'High' | 'Medium' | 'Low' | 'Holiday' | 'Non-Economic';

export interface ForexCalendarEvent {
  id: string;
  title: string;
  country: string;
  date: string;
  time: string;
  impact: ForexImpact;
  forecast: string;
  previous: string;
  actual?: string;
  comment?: string;
  unit?: string;
  source?: string;
  url: string;
  epoch: number;
  iso: string;
  isAllDay: boolean;
}

export type MarketNewsCategory = 'all' | 'crypto' | 'nasdaq' | 'dollar' | 'crude' | 'india';

export interface MarketNewsItem {
  id: string;
  category: Exclude<MarketNewsCategory, 'all'>;
  categoryLabel: string;
  title: string;
  link: string;
  source: string;
  publishedAt: string;
  publishedEpoch: number;
}

export interface MacroSignal {
  kind: 'opportunity' | 'warning' | 'watch';
  title: string;
  detail: string;
  atMs?: number;
}

export interface FastInfoRow {
  symbol: string;
  group?: string;
  price: string;
  prev_close?: string;
  change_pct?: string;
  currency?: string;
  status?: string;
  last_trade_epoch?: string;
  last_trade_utc?: string;
  last_trade_local?: string;
  age_sec?: string;
  fetched_epoch?: string;
  fetched_utc?: string;
  cache_age_sec?: string;
  market_state?: string;
  is_live?: string;
  source?: string;
  exchange_tz?: string;
  error?: string;
  [key: string]: string | undefined;
}

export interface NseRangeConfig {
  preset: string;
  start: string;
  end: string;
  series: string;
}

export interface ComparisonSeriesItem {
  sym: string;
  data: Candle[];
  visible: boolean;
  error?: boolean;
}

export type PortfolioAssetClass = 'Stock' | 'Crypto' | 'Index/ETF' | 'Commodity' | 'Forex';

export interface PortfolioHoldingItem {
  id: string;
  uid?: string;
  symbol: string;
  source: SymbolSource;
  name?: string;
  assetClass: PortfolioAssetClass;
  qty: number;
  avgCost: number;
  currency: 'INR' | 'USD';
  targetPrice?: number;
  stopLoss?: number;
  notes?: string;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface SimTradeItem {
  id: string;
  uid?: string;
  symbol: string;
  source: SymbolSource;
  side: 'LONG' | 'SHORT';
  qty: number;
  entryPrice: number;
  exitPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  leverage: number;
  marginMode?: 'ISOLATED' | 'CROSS';
  feePaidUsd?: number;
  fundingRatePer8h?: number;
  tp1Price?: number;
  tp1ClosePct?: number;
  tp1Executed?: boolean;
  moveSlToBeOnTp1?: boolean;
  trailingStopPct?: number;
  trailingPeakPrice?: number;
  trailingStopPrice?: number;
  marginUsedUsd: number;
  currency: 'INR' | 'USD';
  status: 'OPEN' | 'CLOSED';
  realizedPnlUsd: number;
  notes?: string;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface SimPendingOrder {
  id: string;
  symbol: string;
  source: SymbolSource;
  side: 'LONG' | 'SHORT';
  orderType: 'LIMIT' | 'STOP_CONDITIONAL';
  triggerPrice: number;
  qty: number;
  leverage: number;
  marginMode: 'ISOLATED' | 'CROSS';
  marginReservedUsd: number;
  feeRatePct?: number;
  fundingRatePer8h?: number;
  currency: 'INR' | 'USD';
  stopLoss?: number;
  takeProfit?: number;
  tp1Price?: number;
  tp1ClosePct?: number;
  moveSlToBeOnTp1?: boolean;
  trailingStopPct?: number;
  notes?: string;
  createdAtMs: number;
}

export type AlertConditionKind =
  | 'PRICE'
  | 'RSI_ABOVE'
  | 'RSI_BELOW'
  | 'EMA_GOLDEN'
  | 'EMA_DEATH'
  | 'SUPERTREND_BULL'
  | 'SUPERTREND_BEAR'
  | 'VOL_SPIKE'
  | 'BREAKOUT_CONFIRMED_LONG'
  | 'BREAKOUT_CONFIRMED_SHORT'
  | 'RETEST_BOUNCE_LONG'
  | 'RETEST_BOUNCE_SHORT'
  | 'LIQUIDITY_SWEEP_LONG'
  | 'LIQUIDITY_SWEEP_SHORT'
  | 'DECISION_LONG'
  | 'DECISION_SHORT'
  | 'EARLY_BREAKOUT_LONG'
  | 'EARLY_BREAKDOWN_SHORT';

export interface SimPriceAlert {
  id: string;
  symbol: string;
  source: SymbolSource;
  targetPrice: number;
  direction: 'ABOVE' | 'BELOW';
  conditionKind?: AlertConditionKind;
  tf?: string;
  threshold?: number;
  label?: string;
  sound: boolean;
  active: boolean;
  createdAtMs: number;
  triggeredAtMs?: number;
}

export interface SimPrefillTarget {
  sym: string;
  src: SymbolSource;
  side?: 'LONG' | 'SHORT';
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  mode?: 'replace' | 'levels';
}

export interface WatchlistEntry {
  id: string;
  uid?: string;
  symbol: string;
  source: SymbolSource;
  label?: string;
  alertAbove?: number;
  alertBelow?: number;
  notes?: string;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export type BreakoutTimeframe = '5m' | '15m' | '1h' | '4h' | '1d';
export type BreakoutStatus = 'BREAKOUT' | 'NEAR BREAKOUT';
export type VolumeConfirmation = 'CONFIRMED' | 'BUILDING' | 'WEAK';

export interface BreakoutSetup {
  id: string;
  symbol: string;
  label: string;
  name: string;
  category: 'crypto' | 'metal' | 'crude';
  core: boolean;
  market: 'spot' | 'fut';
  tf: BreakoutTimeframe;
  side: 'LONG' | 'SHORT';
  status: BreakoutStatus;
  currentPrice: number;
  levelPrice: number;
  levelTouches: number;
  levelAgeBars: number;
  distancePct: number; // signed % from level (+ above resistance / - below support)
  absDistancePct: number;
  atr14: number;
  rvol: number; // volume relative to 20-bar avg
  volRamp: number; // 3-bar vs prior 10-bar avg volume
  volumeConfirmation: VolumeConfirmation;
  candleConvictionPct: number; // 0-100 close strength in breakout direction
  obvRising: boolean;
  entryPrice: number;
  entryZone: [number, number];
  structuralSlPrice: number;
  structuralRiskUsd: number;
  stopLoss: number;
  appliedRiskUsd: number;
  slMode: 'CALCULATED' | 'CAPPED';
  target1: number;
  target2: number;
  target3: number;
  expectedReturnT1Usd: number;
  expectedReturnT2Usd: number;
  expectedReturnT3Usd: number;
  riskRewardT1: number;
  riskRewardT2: number;
  lotSize: number;
  notionalUsd: number;
  score: number; // 0-100 composite quality score
  detectedAt: number;
  breakoutBarTime: number;
  touchBarTimes: number[];
  note: string;
  volatilityRegime?: VolatilityRegime;
  atrExpansionRatio?: number;
  bbWidthPercentile?: number;
  brokerId?: string;
  brokerName?: string;
  dollarPerPoint?: number;
  pointsPerDollarAt001?: number;
  marginDivisor?: number;
  marginBlockedUsd?: number;
  estChargesUsd?: number;
  setupPattern?: 'FRESH_BREAKOUT' | 'BREAK_RETEST' | 'LIQUIDITY_SWEEP' | 'COILING';
  trapRisk?: 'LOW' | 'MODERATE' | 'HIGH';
  patternNote?: string;
  decisionGate?: {
    action: string;
    takePct: number;
    fakeoutScore: number;
    setupQuality: number;
    sizing: string;
  };
}

export type VolatilityRegime = 'EXTREME_SPIKE' | 'ELEVATED' | 'SQUEEZE' | 'NORMAL';

export interface VolatilityAlertInfo {
  regime: VolatilityRegime;
  isAlert: boolean;
  title: string;
  detail: string;
  atr14: number;
  atrPct: number;
  atrExpansion: number;
  barTrRatio: number;
  bbWidthPct: number;
  bbWidthPercentile: number;
  slToAtrRatio: number;
  slWarning: string | null;
}

export type HistoricalBreakoutOutcome = 'WIN_T2' | 'WIN_T1' | 'LOSS' | 'OPEN';

export interface HistoricalBreakoutSignal {
  id: string;
  barIdx: number;
  barTime: number;
  levelStartTime: number;
  levelEndTime: number;
  side: 'LONG' | 'SHORT';
  levelPrice: number;
  levelTouches: number;
  entryPrice: number;
  stopLoss: number;
  target1: number;
  target2: number;
  rvol: number;
  volumeConfirmation: VolumeConfirmation;
  outcome: HistoricalBreakoutOutcome;
  realizedR: number;
  mfeR: number;
  barsToResolve: number;
}

export interface RiskRewardSuggestion {
  headline: string;
  targetPlan: string;
  riskPlan: string;
  volumeAdvice: string;
  breakevenWinPct: number;
  verdict: 'FAVORABLE' | 'SELECTIVE' | 'CAUTIOUS';
}

export interface HistoricalBacktestSummary {
  signals: HistoricalBreakoutSignal[];
  total: number;
  decided: number;
  winsT1: number;
  winsT2: number;
  losses: number;
  winRatePct: number;
  t2HitRatePct: number;
  volConfirmedTotal: number;
  volConfirmedWinRatePct: number;
  longDecided: number;
  longWinRatePct: number;
  shortDecided: number;
  shortWinRatePct: number;
  avgR: number;
  avgMfeR: number;
  expectancyUsd: number;
}

export interface BreakoutAlertRule {
  id: string;
  symbol: string;
  label: string;
  timeframes: BreakoutTimeframe[];
  direction: 'BOTH' | 'LONG' | 'SHORT';
  triggerOn: 'BREAKOUT_ONLY' | 'BREAKOUT_OR_NEAR';
  minVolConfirm: 'ANY' | 'BUILDING_OR_CONFIRMED' | 'CONFIRMED_ONLY';
  notifyToast: boolean;
  notifyPush: boolean;
  enabled: boolean;
  createdAt: number;
  lastTriggeredAt?: number;
}

export interface BreakoutAlertTriggerLog {
  id: string;
  ruleId: string;
  setupId: string;
  symbol: string;
  label: string;
  tf: BreakoutTimeframe;
  side: 'LONG' | 'SHORT';
  status: BreakoutStatus;
  levelPrice: number;
  entryPrice: number;
  rvol: number;
  volumeConfirmation: VolumeConfirmation;
  triggeredAt: number;
}

export interface BrokerAssetRate {
  symbol: string;
  label: string;
  /** Price change required to earn $1 return at 0.01 lot (e.g. 5 for XAUT MiniGold, 100 for BTC, 1 for ZEC/SOL/CRUDE) */
  pointsPerDollarAt001: number;
  /** Divisor in Margin Blocked = (Price * LotSize) / marginDivisor (e.g. 25 for XAUT, 250 for BTC, 1 for ZEC, 0.5 for SOL/CRUDE) */
  marginDivisor: number;
  /** Custom arithmetic formula for margin blocked using variables: price, qty (e.g. "price * qty / 25") */
  marginFormula?: string;
  /** Custom arithmetic formula for USD return using variables: change, qty, price (e.g. "change * (qty / 0.01) / 5") */
  returnFormula?: string;
}

export interface BrokerProfile {
  id: string;
  name: string;
  isBuiltin?: boolean;
  defaultLotSize: number;
  defaultSlCapUsd: number;
  /** Fixed commission / brokerage in USD per 0.01 lot (round-turn) */
  feePer001LotUsd: number;
  /** Variable spread / commission fee as % of notional exposure (round-turn) */
  roundTurnPct: number;
  /** Estimated overnight swap / holding fee per 0.01 lot per day in USD */
  swapDailyPer001Usd: number;
  /** Per-symbol overrides (keyed by symbol e.g. XAUTUSDT, BTCUSDT, ZECUSDT, SOLUSDT, CLUSDT) */
  assetRates: Record<string, BrokerAssetRate>;
  /** Fallback rates by asset category */
  categoryDefaults: Record<
    'crypto' | 'metal' | 'crude',
    {
      pointsPerDollarAt001: number;
      marginDivisor: number;
      marginFormula?: string;
      returnFormula?: string;
    }
  >;
}

export interface PageSheetTable {
  tabName: string;
  headers: string[];
  rows: (string | number)[][];
  description?: string;
}

export interface SheetSyncConfig {
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  positionsTab: string;
  watchlistTab: string;
  autoPullEnabled: boolean;
  autoPageSyncEnabled?: boolean;
  lastSyncedAtMs?: number;
  lastPageSyncedAtMs?: number;
  lastPageSyncedTab?: string;
  lastSyncDirection?: 'create' | 'pull' | 'push' | 'auto';
}

export interface SheetTabInfo {
  sheetId: number;
  title: string;
  index: number;
  rowCount?: number;
}

export interface SheetSyncSnapshot {
  positionsHash: string;
  watchlistHash: string;
  positionsCount: number;
  watchlistCount: number;
  capturedAtMs: number;
  positionKeys: Record<string, string>;
  watchlistKeys: Record<string, string>;
}

export interface SheetSyncDiffSummary {
  positionsAdded: string[];
  positionsUpdated: string[];
  positionsRemoved: string[];
  watchlistAdded: string[];
  watchlistUpdated: string[];
  watchlistRemoved: string[];
  totalChanges: number;
}

export interface WorkspacePreset {
  id: string;
  name: string;
  description?: string;
  isStarter?: boolean;
  nav: NavGroupId;
  page: ViewId;
  sym: string;
  src: SymbolSource;
  tf: string;
  dataSource: 'spot' | 'fut';
  layoutMode: ChartLayoutMode;
  cleanChart: boolean;
  overlays?: {
    ema?: boolean;
    ema9_200?: boolean;
    bbOn?: boolean;
    showVWAP?: boolean;
    showST?: boolean;
    smcOn?: boolean;
    srOn?: boolean;
    vpOn?: boolean;
    majorVolLevelsOn?: boolean;
    liveImbalanceOn?: boolean;
    recentTradesOn?: boolean;
    whaleTrackingOn?: boolean;
  };
  multiSlots?: MultiChartSlot[];
  createdAtMs: number;
}

export interface UnifiedNotification {
  id: string;
  category: 'price' | 'breakout' | 'simulator' | 'macro' | 'system';
  message: string;
  symbol?: string;
  source?: SymbolSource;
  atMs: number;
  read: boolean;
}

