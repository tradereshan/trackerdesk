import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Award,
  Bell,
  BellRing,
  Briefcase,
  Check,
  Copy,
  Download,
  Flame,
  History,
  LineChart,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Star,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  Asset,
  BreakoutAlertRule,
  BreakoutAlertTriggerLog,
  BreakoutSetup,
  BreakoutTimeframe,
  BrokerProfile,
  PageSheetTable,
  SimPrefillTarget,
  SymbolSource,
} from '../types';
import { ASSETS } from '../services/symbols';
import { useAppData } from '../contexts/AppDataContext';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { downloadLocal, readStorageJson, writeStorageJson } from '../utils/format';
import { MAX_ALERT_AGE_MS, normalizeAlarmSymbol } from '../utils/alertDedupe';
import { playBreakoutAlertChime } from '../utils/sound';
import {
  BROKERS_UPDATED_EVENT,
  readActiveBrokerId,
  readBrokerProfiles,
  writeActiveBrokerId,
  writeBrokerProfiles,
} from '../utils/brokerConfig';
import {
  SCAN_TIMEFRAMES,
  fmtSetupPrice,
  recalculateSetupRisk,
  scanBreakoutUniverse,
} from '../utils/breakoutScanner';
import { subscribeMiniTickers } from '../services/binanceWs';
import { loadKlines } from '../services/marketApi';
import {
  BtcRegimeSnapshot,
  evaluateBtcRegimeFromCandles,
  evaluateRegimeGuard,
} from '../utils/tradeRegimeGuard';
import { recordSignalLedgerEntry } from '../utils/signalLedger';
import { BreakoutLiveChart } from './BreakoutLiveChart';
import { BreakoutAlertModal } from './BreakoutAlertModal';
import { BrokerConfigModal } from './BrokerConfigModal';
import { EarlyBreakoutRadarBar } from './EarlyBreakoutRadarBar';
import { DriveScreenshotsPanel } from './DriveScreenshotsPanel';
import {
  BreakoutHeatmapOverlay,
  computeSetupIntensity,
} from './BreakoutHeatmapOverlay';

interface LevelBreakoutScannerViewProps {
  theme: 'slate' | 'paper';
  onSelectSymbol: (
    sym: string,
    src: SymbolSource,
    explicitTf?: string,
    explicitMkt?: 'spot' | 'fut'
  ) => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onToast?: (msg: string) => void;
}

type UniverseFilter = 'all' | 'core' | 'crypto' | 'metal' | 'crude';
type StatusFilter = 'all' | 'BREAKOUT' | 'NEAR BREAKOUT';
type SideFilter = 'all' | 'LONG' | 'SHORT';

const CUSTOM_WATCH_KEY = 'trackerdesk-breakout-custom-v1';
const ALERT_RULES_KEY = 'trackerdesk-breakout-alerts-v1';
const ALERT_LOGS_KEY = 'trackerdesk-breakout-alert-logs-v1';
const ALERT_SEEN_KEY = 'trackerdesk-breakout-seen-v1';

function readCustomAssets(): Asset[] {
  const raw = readStorageJson<unknown>(CUSTOM_WATCH_KEY, []);
  return Array.isArray(raw)
    ? raw.filter((x): x is Asset => !!x && typeof x.s === 'string' && typeof x.l === 'string')
    : [];
}

function readStoredBreakoutAlerts(): BreakoutAlertRule[] {
  const raw = readStorageJson<unknown>(ALERT_RULES_KEY, []);
  return Array.isArray(raw) ? (raw as BreakoutAlertRule[]) : [];
}

function dedupeBreakoutLogs(logs: BreakoutAlertTriggerLog[]): BreakoutAlertTriggerLog[] {
  const now = Date.now();
  const recent = logs.filter(
    (row) => row.triggeredAt && Number.isFinite(row.triggeredAt) && now - row.triggeredAt <= MAX_ALERT_AGE_MS
  );
  const ordered = [...recent].sort((a, b) => (b.triggeredAt || 0) - (a.triggeredAt || 0));
  const seen = new Set<string>();
  const out: BreakoutAlertTriggerLog[] = [];
  for (const row of ordered) {
    const key = normalizeAlarmSymbol(row.symbol) || row.symbol.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out.slice(0, 30);
}

function readStoredAlertLogs(): BreakoutAlertTriggerLog[] {
  const raw = readStorageJson<unknown>(ALERT_LOGS_KEY, []);
  return Array.isArray(raw) ? dedupeBreakoutLogs(raw as BreakoutAlertTriggerLog[]) : [];
}

function readSeenTriggerKeys(): string[] {
  const raw = readStorageJson<unknown>(ALERT_SEEN_KEY, []);
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
}

function sendPushNotification(title: string, body: string, tag?: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body, tag });
  } catch {
    // ignore browser notification failures
  }
}

export const LevelBreakoutScannerView: React.FC<LevelBreakoutScannerViewProps> = ({
  theme,
  onSelectSymbol,
  onSimulateSymbol,
  onToast,
}) => {
  const { watchlist, addWatchlistItem, addHolding } = useAppData();
  const [customAssets, setCustomAssets] = useState<Asset[]>(readCustomAssets);
  const [customInput, setCustomInput] = useState('');

  const [alertRules, setAlertRules] = useState<BreakoutAlertRule[]>(readStoredBreakoutAlerts);
  const [alertLogs, setAlertLogs] = useState<BreakoutAlertTriggerLog[]>(readStoredAlertLogs);
  const [autoMonitorAlerts, setAutoMonitorAlerts] = useState<boolean>(true);
  const [alertModalOpen, setAlertModalOpen] = useState<boolean>(false);
  const [alertDraftTarget, setAlertDraftTarget] = useState<{
    symbol?: string;
    tf?: BreakoutTimeframe;
    side?: 'BOTH' | 'LONG' | 'SHORT';
  }>({});
  const seenTriggerKeysRef = useRef<Set<string>>(new Set(readSeenTriggerKeys()));

  const [universeFilter, setUniverseFilter] = useState<UniverseFilter>('all');
  const [tfFilter, setTfFilter] = useState<'all' | BreakoutTimeframe>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sideFilter, setSideFilter] = useState<SideFilter>('all');
  const [volConfirmedOnly, setVolConfirmedOnly] = useState<boolean>(false);
  const [volAlertsOnly, setVolAlertsOnly] = useState<boolean>(false);
  const [hideTraps, setHideTraps] = useState<boolean>(false);
  const [highConvictionOnly, setHighConvictionOnly] = useState<boolean>(false);
  const [btcRegime, setBtcRegime] = useState<BtcRegimeSnapshot | null>(null);
  const [showHistoricalBreakouts, setShowHistoricalBreakouts] = useState<boolean>(false);
  const [showWinRate, setShowWinRate] = useState<boolean>(false);
  const [showHeatmap, setShowHeatmap] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState('');

  // Broker profiles (Dana, Shark, custom) + default rates/charges
  const [brokers, setBrokers] = useState<BrokerProfile[]>(readBrokerProfiles);
  const [activeBrokerId, setActiveBrokerId] = useState<string>(readActiveBrokerId);
  const [brokerModalOpen, setBrokerModalOpen] = useState<boolean>(false);

  useEffect(() => {
    const syncBrokers = () => {
      setBrokers(readBrokerProfiles());
      setActiveBrokerId(readActiveBrokerId());
    };
    window.addEventListener(BROKERS_UPDATED_EVENT, syncBrokers);
    return () => window.removeEventListener(BROKERS_UPDATED_EVENT, syncBrokers);
  }, []);

  const activeBroker = useMemo(
    () => brokers.find((b) => b.id === activeBrokerId) || brokers[0],
    [brokers, activeBrokerId]
  );

  // Risk & Lot defaults per active broker: 0.01 min lot, $3 max SL cap (or calculated SL, whichever is less)
  const [lotSizeInput, setLotSizeInput] = useState<string>(() =>
    String(activeBroker?.defaultLotSize ?? 0.01)
  );
  const [maxRiskInput, setMaxRiskInput] = useState<string>(() =>
    String(activeBroker?.defaultSlCapUsd ?? 3)
  );

  const handleSwitchBroker = useCallback(
    (nextId: string) => {
      setActiveBrokerId(nextId);
      writeActiveBrokerId(nextId);
      const found = brokers.find((b) => b.id === nextId);
      if (found) {
        setLotSizeInput(String(found.defaultLotSize));
        setMaxRiskInput(String(found.defaultSlCapUsd));
        onToast?.(`Switched broker to ${found.name}.`);
      }
    },
    [brokers, onToast]
  );

  const handleSaveBrokers = useCallback(
    (next: BrokerProfile[]) => {
      setBrokers(next);
      writeBrokerProfiles(next);
      const active = next.find((b) => b.id === activeBrokerId) || next[0];
      if (active) {
        setLotSizeInput(String(active.defaultLotSize));
        setMaxRiskInput(String(active.defaultSlCapUsd));
      }
    },
    [activeBrokerId]
  );

  const lotSize = useMemo(() => {
    const n = Number(lotSizeInput);
    return Number.isFinite(n) && n > 0 ? n : 0.01;
  }, [lotSizeInput]);

  const maxRiskUsd = useMemo(() => {
    const n = Number(maxRiskInput);
    return Number.isFinite(n) && n > 0 ? n : 3.0;
  }, [maxRiskInput]);

  const [rawSetups, setRawSetups] = useState<BreakoutSetup[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [lastScannedAt, setLastScannedAt] = useState<number>(0);
  const [scanStats, setScanStats] = useState<{ scanned: number; failed: number }>({
    scanned: 0,
    failed: 0,
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [wsLivePrices, setWsLivePrices] = useState<Record<string, number>>({});
  const chartSectionRef = useRef<HTMLDivElement>(null);

  const allAssets = useMemo(() => {
    const seen = new Set<string>();
    const list: Asset[] = [];
    for (const a of [...ASSETS, ...customAssets]) {
      if (seen.has(a.s)) continue;
      seen.add(a.s);
      list.push(a);
    }
    // Include crypto/Binance tickers from user's global Watchlist
    for (const w of watchlist) {
      if (w.source !== 'bn') continue;
      const sym = w.symbol.toUpperCase();
      if (seen.has(sym)) continue;
      seen.add(sym);
      list.push({
        s: sym,
        l: sym.replace(/USDT$/, ''),
        n: w.label || `${sym.replace(/USDT$/, '')} Watchlist`,
        cat: 'crypto',
        core: false,
      });
    }
    return list;
  }, [customAssets, watchlist]);

  const persistAlertRules = useCallback((next: BreakoutAlertRule[]) => {
    setAlertRules(next);
    writeStorageJson(ALERT_RULES_KEY, next);
  }, []);

  const persistAlertLogs = useCallback((next: BreakoutAlertTriggerLog[]) => {
    setAlertLogs(next);
    writeStorageJson(ALERT_LOGS_KEY, next);
  }, []);

  const persistSeenKeys = useCallback((setObj: Set<string>) => {
    writeStorageJson(ALERT_SEEN_KEY, [...setObj].slice(-250));
  }, []);

  const setupMatchesRule = useCallback((s: BreakoutSetup, r: BreakoutAlertRule): boolean => {
    if (!r.enabled) return false;
    if (s.symbol.toUpperCase() !== r.symbol.toUpperCase()) return false;
    if (!r.timeframes.includes(s.tf)) return false;
    if (r.direction !== 'BOTH' && s.side !== r.direction) return false;
    if (r.triggerOn === 'BREAKOUT_ONLY' && s.status !== 'BREAKOUT') return false;
    if (r.minVolConfirm === 'CONFIRMED_ONLY' && s.volumeConfirmation !== 'CONFIRMED') return false;
    if (r.minVolConfirm === 'BUILDING_OR_CONFIRMED' && s.volumeConfirmation === 'WEAK') return false;
    return true;
  }, []);

  const ruleDedupeKey = (ruleId: string, s: BreakoutSetup) =>
    s.status === 'BREAKOUT'
      ? `${ruleId}|${s.id}|${s.breakoutBarTime}`
      : `${ruleId}|${s.id}|NEAR`;

  const evaluateBreakoutAlertRules = useCallback(
    (candidateSetups: BreakoutSetup[], currentRules: BreakoutAlertRule[]) => {
      if (!candidateSetups.length || !currentRules.some((r) => r.enabled)) return;
      const seen = seenTriggerKeysRef.current;
      const triggeredRuleIds = new Set<string>();
      const newLogs: BreakoutAlertTriggerLog[] = [];
      const now = Date.now();

      for (const rule of currentRules) {
        if (!rule.enabled) continue;
        for (const s of candidateSetups) {
          if (!setupMatchesRule(s, rule)) continue;
          const k = ruleDedupeKey(rule.id, s);
          if (seen.has(k)) continue;
          seen.add(k);
          triggeredRuleIds.add(rule.id);

          const msg = `${s.label} (${s.tf}) ${s.status} ${s.side} @ Lvl ${fmtSetupPrice(s.levelPrice)} · RVOL ${s.rvol.toFixed(2)}x (${s.volumeConfirmation})`;
          if (rule.notifyToast) {
            onToast?.(`Breakout Alert: ${msg}`);
          }
          if (rule.notifyPush) {
            sendPushNotification(`Breakout Alert · ${s.label} (${s.tf})`, msg, k);
          }

          newLogs.push({
            id: `log_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
            ruleId: rule.id,
            setupId: s.id,
            symbol: s.symbol,
            label: s.label,
            tf: s.tf,
            side: s.side,
            status: s.status,
            levelPrice: s.levelPrice,
            entryPrice: s.entryPrice,
            rvol: s.rvol,
            volumeConfirmation: s.volumeConfirmation,
            triggeredAt: now,
          });
        }
      }

      if (newLogs.length > 0) {
        playBreakoutAlertChime();
        persistSeenKeys(seen);
        setAlertLogs((prev) => {
          const next = dedupeBreakoutLogs([...newLogs, ...prev]);
          writeStorageJson(ALERT_LOGS_KEY, next);
          return next;
        });
        setAlertRules((prev) => {
          const next = prev.map((r) =>
            triggeredRuleIds.has(r.id) ? { ...r, lastTriggeredAt: now } : r
          );
          writeStorageJson(ALERT_RULES_KEY, next);
          return next;
        });
      }
    },
    [onToast, persistSeenKeys, setupMatchesRule]
  );

  const alertRulesRef = useRef<BreakoutAlertRule[]>(alertRules);
  alertRulesRef.current = alertRules;

  const runScan = useCallback(async () => {
    setLoading(true);
    setProgress({ done: 0, total: allAssets.length * SCAN_TIMEFRAMES.length });
    try {
      const [result, btcCandles] = await Promise.all([
        scanBreakoutUniverse({
          assets: allAssets,
          timeframes: SCAN_TIMEFRAMES,
          lotSize,
          maxRiskUsd,
          broker: activeBroker,
          onProgress: (done, total) => setProgress({ done, total }),
        }),
        loadKlines('BTCUSDT', '1h', 80, 'auto').catch(() => []),
      ]);
      const nextRegime = btcCandles.length >= 30 ? evaluateBtcRegimeFromCandles(btcCandles, '1h') : null;
      if (nextRegime) setBtcRegime(nextRegime);
      setRawSetups(result.setups);
      setScanStats({ scanned: result.scannedTasks, failed: result.failedTasks });
      setLastScannedAt(Date.now());
      evaluateBreakoutAlertRules(result.setups, alertRulesRef.current);

      // Auto-log high-conviction non-trap breakouts into Forward Signal Accuracy Ledger
      for (const s of result.setups) {
        if (
          s.status === 'BREAKOUT' &&
          s.trapRisk !== 'HIGH' &&
          (s.decisionGate?.takePct ?? 0) >= 60
        ) {
          recordSignalLedgerEntry({
            symbol: s.symbol,
            tf: s.tf,
            side: s.side,
            source: 'BREAKOUT_SCANNER',
            setupPattern: s.setupPattern,
            action: s.decisionGate?.action ?? (s.side === 'LONG' ? 'execute_long' : 'execute_short'),
            entryPrice: s.entryPrice,
            stopLoss: s.stopLoss,
            target1: s.target1,
            takePct: s.decisionGate?.takePct ?? 60,
            fakeoutScore: s.decisionGate?.fakeoutScore ?? 1,
          });
        }
      }
    } finally {
      setLoading(false);
    }
  }, [allAssets, lotSize, maxRiskUsd, activeBroker, evaluateBreakoutAlertRules]);

  useEffect(() => {
    runScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allAssets.length]);

  const evaluateBreakoutAlertRulesRef = useRef(evaluateBreakoutAlertRules);
  evaluateBreakoutAlertRulesRef.current = evaluateBreakoutAlertRules;

  const rawSetupsRef = useRef<BreakoutSetup[]>(rawSetups);
  rawSetupsRef.current = rawSetups;

  const assetMarketBySymRef = useRef<Map<string, 'spot' | 'fut'>>(new Map());
  useEffect(() => {
    const m = new Map<string, 'spot' | 'fut'>();
    for (const a of allAssets) {
      m.set(a.s.toUpperCase(), a.m === 'fut' ? 'fut' : 'spot');
    }
    assetMarketBySymRef.current = m;
  }, [allAssets]);

  // Real-time Binance !miniTicker@arr WebSocket stream: live prices, distances & instant level-cross detection
  useEffect(() => {
    const unsub = subscribeMiniTickers((snap) => {
      const nextCorePrices: Record<string, number> = {};
      assetMarketBySymRef.current.forEach((mkt, s) => {
        const entry = snap.get(s, mkt);
        if (entry) nextCorePrices[s] = entry.price;
      });
      if (Object.keys(nextCorePrices).length > 0) {
        setWsLivePrices((prev) => {
          let dirty = false;
          for (const [k, p] of Object.entries(nextCorePrices)) {
            if (prev[k] !== p) {
              dirty = true;
              break;
            }
          }
          return dirty ? { ...prev, ...nextCorePrices } : prev;
        });
      }

      const flippedToBreakout: BreakoutSetup[] = [];
      const currentSetups = rawSetupsRef.current;
      if (currentSetups.length > 0) {
        for (const s of currentSetups) {
          const entry = snap.get(s.symbol, s.market);
          if (!entry || s.status !== 'NEAR BREAKOUT' || s.levelPrice <= 0) continue;
          const livePrice = entry.price;
          const crossedUp = s.side === 'LONG' && livePrice > s.levelPrice;
          const crossedDn = s.side === 'SHORT' && livePrice < s.levelPrice;
          if (crossedUp || crossedDn) {
            const distPct = Number((((livePrice - s.levelPrice) / s.levelPrice) * 100).toFixed(2));
            flippedToBreakout.push({
              ...s,
              currentPrice: livePrice,
              distancePct: distPct,
              status: 'BREAKOUT',
              entryPrice: livePrice,
            });
          }
        }
      }

      setRawSetups((prev) => {
        if (!prev.length) return prev;
        let dirty = false;
        const next = prev.map((s) => {
          const entry = snap.get(s.symbol, s.market);
          if (!entry) return s;
          const livePrice = entry.price;
          const distPct =
            s.levelPrice > 0
              ? Number((((livePrice - s.levelPrice) / s.levelPrice) * 100).toFixed(2))
              : s.distancePct;

          let nextStatus = s.status;
          let nextEntry = s.entryPrice;
          if (s.status === 'NEAR BREAKOUT' && s.levelPrice > 0) {
            const crossedUp = s.side === 'LONG' && livePrice > s.levelPrice;
            const crossedDn = s.side === 'SHORT' && livePrice < s.levelPrice;
            if (crossedUp || crossedDn) {
              nextStatus = 'BREAKOUT';
              nextEntry = livePrice;
            }
          }

          if (livePrice === s.currentPrice && distPct === s.distancePct && nextStatus === s.status) {
            return s;
          }
          dirty = true;
          return {
            ...s,
            currentPrice: livePrice,
            distancePct: distPct,
            status: nextStatus,
            entryPrice: nextEntry,
          };
        });
        return dirty ? next : prev;
      });

      if (flippedToBreakout.length > 0 && autoMonitorAlerts) {
        evaluateBreakoutAlertRulesRef.current(flippedToBreakout, alertRulesRef.current);
      }
    });
    return unsub;
  }, [autoMonitorAlerts]);

  // Recalculate Risk / SL / Margin / Returns immediately when lot size, max risk, or broker changes
  const sizedSetups = useMemo(
    () => rawSetups.map((s) => recalculateSetupRisk(s, lotSize, maxRiskUsd, activeBroker)),
    [rawSetups, lotSize, maxRiskUsd, activeBroker]
  );

  const filteredSetups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sizedSetups.filter((s) => {
      if (universeFilter === 'core' && !s.core) return false;
      if (
        (universeFilter === 'crypto' || universeFilter === 'metal' || universeFilter === 'crude') &&
        s.category !== universeFilter
      ) {
        return false;
      }
      if (tfFilter !== 'all' && s.tf !== tfFilter) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (sideFilter !== 'all' && s.side !== sideFilter) return false;
      if (volConfirmedOnly && s.volumeConfirmation === 'WEAK') return false;
      if (
        volAlertsOnly &&
        s.volatilityRegime !== 'EXTREME_SPIKE' &&
        s.volatilityRegime !== 'SQUEEZE'
      ) {
        return false;
      }
      if (hideTraps && (s.setupPattern === 'LIQUIDITY_SWEEP' || s.trapRisk === 'HIGH')) {
        return false;
      }
      if (highConvictionOnly && (s.decisionGate?.takePct ?? 0) < 55) {
        return false;
      }
      if (q) {
        const hay = `${s.symbol} ${s.label} ${s.name} ${s.category} ${s.tf} ${s.note}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sizedSetups, universeFilter, tfFilter, statusFilter, sideFilter, volConfirmedOnly, volAlertsOnly, hideTraps, highConvictionOnly, searchQuery]);

  const summary = useMemo(() => {
    const breakouts = filteredSetups.filter((s) => s.status === 'BREAKOUT');
    const nearBreakouts = filteredSetups.filter((s) => s.status === 'NEAR BREAKOUT');
    const volConfirmed = filteredSetups.filter((s) => s.volumeConfirmation === 'CONFIRMED');
    const cappedCount = filteredSetups.filter((s) => s.slMode === 'CAPPED').length;
    const calcCount = filteredSetups.filter((s) => s.slMode === 'CALCULATED').length;
    const spikeAlerts = sizedSetups.filter((s) => s.volatilityRegime === 'EXTREME_SPIKE');
    const squeezeAlerts = sizedSetups.filter((s) => s.volatilityRegime === 'SQUEEZE');
    return {
      total: filteredSetups.length,
      breakouts: breakouts.length,
      nearBreakouts: nearBreakouts.length,
      volConfirmed: volConfirmed.length,
      cappedCount,
      calcCount,
      spikeCount: spikeAlerts.length,
      squeezeCount: squeezeAlerts.length,
      volAlertTotal: spikeAlerts.length + squeezeAlerts.length,
      topVolAlerts: [...spikeAlerts, ...squeezeAlerts].slice(0, 4),
    };
  }, [filteredSetups, sizedSetups]);

  const breakoutSheetTables = useMemo<PageSheetTable[]>(() => {
    return [
      {
        tabName: 'Crypto - Breakout Scanner',
        description: `Level breakout & volume confirmation setups (${filteredSetups.length} active rows)`,
        headers: [
          'Symbol',
          'Market',
          'Timeframe',
          'Side',
          'Status',
          'CurrentPrice',
          'LevelPrice',
          'Touches',
          'DistPct',
          'RVOL',
          'VolConfirm',
          'EntryPrice',
          'StopLoss',
          'Target1',
          'Target2',
          'Score',
          'VolatilityRegime',
        ],
        rows: filteredSetups.map((s) => [
          s.symbol,
          s.market,
          s.tf,
          s.side,
          s.status,
          s.currentPrice,
          s.levelPrice,
          s.levelTouches,
          Number.isFinite(s.distancePct) ? Number(s.distancePct.toFixed(2)) : '',
          Number.isFinite(s.rvol) ? Number(s.rvol.toFixed(2)) : '',
          s.volumeConfirmation,
          s.entryPrice,
          s.stopLoss,
          s.target1,
          s.target2,
          s.score,
          s.volatilityRegime || '',
        ]),
      },
    ];
  }, [filteredSetups]);

  usePublishPageSheet('breakoutScanner', breakoutSheetTables);

  const selectedSetup = useMemo(
    () =>
      sizedSetups.find((s) => s.id === selectedId) ||
      filteredSetups[0] ||
      sizedSetups[0] ||
      null,
    [sizedSetups, filteredSetups, selectedId]
  );

  const focusSetupOnChart = (s: BreakoutSetup, scrollToChart = false) => {
    setSelectedId(s.id);
    if (scrollToChart) {
      chartSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  const coreAssets = useMemo(() => allAssets.filter((a) => a.core), [allAssets]);

  const heatmapAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allAssets.filter((a) => {
      if (universeFilter === 'core' && !a.core) return false;
      if (
        (universeFilter === 'crypto' || universeFilter === 'metal' || universeFilter === 'crude') &&
        (a.cat || 'crypto') !== universeFilter
      ) {
        return false;
      }
      if (q) {
        const hay = `${a.s} ${a.l} ${a.n} ${a.cat || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allAssets, universeFilter, searchQuery]);

  const heatmapSetups = useMemo(
    () => (tfFilter === 'all' ? sizedSetups : sizedSetups.filter((s) => s.tf === tfFilter)),
    [sizedSetups, tfFilter]
  );

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) return;
    const sym = cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`;
    if (allAssets.some((a) => a.s === sym)) {
      setSearchQuery(cleaned.replace(/USDT$/, ''));
      setCustomInput('');
      return;
    }
    const base = sym.replace(/USDT$/, '');
    const nextAsset: Asset = { s: sym, l: base, n: `${base} Pair`, cat: 'crypto', core: true };
    const nextCustom = [...customAssets, nextAsset];
    setCustomAssets(nextCustom);
    writeStorageJson(CUSTOM_WATCH_KEY, nextCustom);
    setCustomInput('');
    onToast?.(`Added ${sym} to tradeable breakout watchlist.`);
  };

  const handleCopyPlan = (s: BreakoutSetup, e: React.MouseEvent) => {
    e.stopPropagation();
    const ptsRate = s.pointsPerDollarAt001 ?? 1;
    const mgnDiv = s.marginDivisor ?? 1;
    const marginUsd = s.marginBlockedUsd ?? 0;
    const chargesUsd = s.estChargesUsd ?? 0;
    const text = [
      `${s.symbol} (${s.label}) · ${s.tf} · ${s.status} ${s.side} | Broker: ${s.brokerName || activeBroker.name}`,
      `Level: ${fmtSetupPrice(s.levelPrice)} (${s.levelTouches} touches) | Current: ${fmtSetupPrice(s.currentPrice)}`,
      `Volume: RVOL ${s.rvol.toFixed(2)}x (${s.volumeConfirmation}) | Ramp ${s.volRamp.toFixed(2)}x`,
      `Lot Size: ${s.lotSize} | Rate: $${ptsRate} move = $1 @ 0.01 | Margin Blocked: $${marginUsd.toFixed(2)} (Px*qty/${mgnDiv}) | Charges: $${chargesUsd.toFixed(2)}`,
      `Entry: ${fmtSetupPrice(s.entryPrice)} (Zone ${fmtSetupPrice(s.entryZone[0])} - ${fmtSetupPrice(s.entryZone[1])})`,
      `Stop Loss: ${fmtSetupPrice(s.stopLoss)} [-$${s.appliedRiskUsd.toFixed(2)} | ${s.slMode === 'CAPPED' ? `$${maxRiskUsd.toFixed(2)} Cap < Calc $${s.structuralRiskUsd.toFixed(2)}` : `Calc SL < $${maxRiskUsd.toFixed(2)} Cap`}]`,
      `T1: ${fmtSetupPrice(s.target1)} (+$${s.expectedReturnT1Usd.toFixed(2)}, Net +$${(s.expectedReturnT1Usd - chargesUsd).toFixed(2)}, ${s.riskRewardT1}R)`,
      `T2: ${fmtSetupPrice(s.target2)} (+$${s.expectedReturnT2Usd.toFixed(2)}, Net +$${(s.expectedReturnT2Usd - chargesUsd).toFixed(2)}, ${s.riskRewardT2}R)`,
      `T3: ${fmtSetupPrice(s.target3)} (+$${s.expectedReturnT3Usd.toFixed(2)})`,
    ].join('\n');
    navigator.clipboard.writeText(text).then(() => {
      setCopiedId(s.id);
      onToast?.(`Copied ${s.symbol} (${s.tf}) setup plan.`);
      setTimeout(() => setCopiedId(null), 1800);
    });
  };

  const handleExportCsv = () => {
    const header = [
      'Broker',
      'Symbol',
      'Label',
      'Category',
      'Market',
      'Timeframe',
      'Status',
      'Side',
      'Level',
      'Touches',
      'Current_Price',
      'Dist_Pct',
      'RVOL',
      'Volume_Status',
      'Lot_Size',
      'Pts_Per_1USD_001',
      'Margin_Divisor',
      'Margin_Blocked_USD',
      'Est_Charges_USD',
      'Entry',
      'Applied_SL',
      'SL_Mode',
      'Calc_Risk_USD',
      'Applied_Risk_USD',
      'Target_1',
      'Return_T1_USD',
      'Target_2',
      'Return_T2_USD',
      'Target_3',
      'Return_T3_USD',
      'RR_T1',
      'Volatility_Regime',
      'ATR_Expansion',
      'BB_Width_PctRank',
      'Score',
    ].join(',');
    const rows = filteredSetups.map((s) =>
      [
        s.brokerName || activeBroker.name,
        s.symbol,
        s.label,
        s.category,
        s.market,
        s.tf,
        s.status,
        s.side,
        s.levelPrice,
        s.levelTouches,
        s.currentPrice,
        s.distancePct,
        s.rvol,
        s.volumeConfirmation,
        s.lotSize,
        s.pointsPerDollarAt001 ?? 1,
        s.marginDivisor ?? 1,
        s.marginBlockedUsd ?? 0,
        s.estChargesUsd ?? 0,
        s.entryPrice,
        s.stopLoss,
        s.slMode,
        s.structuralRiskUsd,
        s.appliedRiskUsd,
        s.target1,
        s.expectedReturnT1Usd,
        s.target2,
        s.expectedReturnT2Usd,
        s.target3,
        s.expectedReturnT3Usd,
        s.riskRewardT1,
        s.volatilityRegime || 'NORMAL',
        s.atrExpansionRatio ?? 1,
        s.bbWidthPercentile ?? 50,
        s.score,
      ].join(',')
    );
    downloadLocal(
      `level-breakouts-${new Date().toISOString().slice(0, 10)}.csv`,
      [header, ...rows].join('\n'),
      'text/csv'
    );
    onToast?.('Exported breakout setups CSV.');
  };

  const activeAlertCount = useMemo(
    () => alertRules.filter((r) => r.enabled).length,
    [alertRules]
  );

  const alertedSymbolSet = useMemo(
    () => new Set(alertRules.filter((r) => r.enabled).map((r) => r.symbol.toUpperCase())),
    [alertRules]
  );

  const openSetAlertModal = (target?: {
    symbol?: string;
    tf?: BreakoutTimeframe;
    side?: 'BOTH' | 'LONG' | 'SHORT';
  }) => {
    setAlertDraftTarget(
      target || {
        symbol: selectedSetup?.symbol || coreAssets[0]?.s || 'BTCUSDT',
        tf: selectedSetup?.tf || '1h',
        side: 'BOTH',
      }
    );
    setAlertModalOpen(true);
  };

  const handleAddAlertRule = (draft: Omit<BreakoutAlertRule, 'id' | 'createdAt'>) => {
    const id = `balert_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const newRule: BreakoutAlertRule = {
      ...draft,
      id,
      createdAt: Date.now(),
    };

    // Baseline existing matching setups so only NEWly detected breakout levels trigger notifications
    const seen = seenTriggerKeysRef.current;
    for (const s of rawSetups) {
      if (setupMatchesRule(s, newRule)) {
        seen.add(ruleDedupeKey(newRule.id, s));
      }
    }
    persistSeenKeys(seen);
    persistAlertRules([newRule, ...alertRules]);
    onToast?.(
      `Alert set for ${newRule.label} (${newRule.timeframes.join(', ')}) — watching for new breakout levels.`
    );
  };

  const handleToggleAlertRule = (id: string) => {
    persistAlertRules(
      alertRules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r))
    );
  };

  const handleDeleteAlertRule = (id: string) => {
    persistAlertRules(alertRules.filter((r) => r.id !== id));
    onToast?.('Breakout alert rule removed.');
  };

  const handleTestAlert = (symbol: string, notifyToast: boolean, notifyPush: boolean) => {
    const msg = `Test alert for ${symbol} — breakout notifications are active.`;
    if (notifyToast) onToast?.(msg);
    if (notifyPush) {
      sendPushNotification(`Breakout Alert Test · ${symbol}`, msg);
    }
    playBreakoutAlertChime();
  };

  const handleAddWatchlistTicker = async (asset: Asset) => {
    try {
      await addWatchlistItem({
        symbol: asset.s,
        source: 'bn',
        label: asset.n || asset.l,
      });
      onToast?.(`Saved ${asset.s} to your Watchlist.`);
    } catch {
      onToast?.(`Unable to add ${asset.s} to Watchlist.`);
    }
  };

  const watchlistSymSet = useMemo(() => {
    const s = new Set<string>();
    for (const w of watchlist) s.add(w.symbol.toUpperCase());
    return s;
  }, [watchlist]);

  const handlePinWatchlistSetup = async (s: BreakoutSetup, e: React.MouseEvent) => {
    e.stopPropagation();
    await addWatchlistItem({
      symbol: s.symbol.toUpperCase(),
      source: 'bn',
      label: s.name || s.label,
      notes: `${s.side} Breakout (${s.tf}) @ ${fmtSetupPrice(s.levelPrice)}`,
    });
    onToast?.(`Pinned ${s.symbol} to Watchlist.`);
  };

  const handleAddPortfolioSetup = async (s: BreakoutSetup, e: React.MouseEvent) => {
    e.stopPropagation();
    await addHolding({
      symbol: s.symbol.toUpperCase(),
      source: 'bn',
      name: s.name || s.label,
      assetClass: s.category === 'crypto' ? 'Crypto' : 'Commodity',
      qty: s.lotSize || 1,
      avgCost: s.currentPrice,
      currency: 'USD',
      stopLoss: s.stopLoss,
      targetPrice: s.target2,
      notes: `Level Breakout (${s.tf})`,
    });
    onToast?.(`Added ${s.lotSize || 1} ${s.label} to Portfolio @ ${fmtSetupPrice(s.currentPrice)}`);
  };

  const handleSimulateSetup = (s: BreakoutSetup, e: React.MouseEvent) => {
    e.stopPropagation();
    onSimulateSymbol?.({
      sym: s.symbol.toUpperCase(),
      src: 'bn',
      side: s.side,
      entryPrice: s.entryPrice,
      stopLoss: s.stopLoss,
      takeProfit: s.target2,
      mode: 'replace',
    });
  };

  const handleJumpFromAlertLog = (log: BreakoutAlertTriggerLog) => {
    const match =
      sizedSetups.find((s) => s.id === log.setupId) ||
      sizedSetups.find((s) => s.symbol === log.symbol && s.tf === log.tf);
    if (match) {
      focusSetupOnChart(match, true);
    } else {
      onSelectSymbol(log.symbol, 'bn', log.tf);
    }
    setAlertModalOpen(false);
  };

  const ctrlClass =
    'px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500';

  return (
    <div className="space-y-4">
      {/* Header & Scanner Parameter Controls */}
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Multi-Timeframe Breakout Engine
              </span>
              <span aria-hidden="true">·</span>
              <span>BTC · SOL · XAUT · CRUDE · ZEC + Main Board &amp; Metals</span>
              {lastScannedAt > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {scanStats.scanned} feeds scanned at {new Date(lastScannedAt).toLocaleTimeString()}
                  </span>
                </>
              )}
            </div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 mt-0.5 flex flex-wrap items-center gap-2">
              <span>Level Breakout &amp; Volume Confirmation Scanner</span>
              {btcRegime && (
                <span
                  title={btcRegime.summary}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-mono text-[10.5px] font-semibold ${
                    btcRegime.state === 'BULL_RISK_ON'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : btcRegime.state === 'BEAR_RISK_OFF' || btcRegime.state === 'VOL_SHOCK'
                        ? 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                        : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {btcRegime.state === 'BULL_RISK_ON' ? (
                    <ShieldCheck className="w-3 h-3" />
                  ) : (
                    <ShieldAlert className="w-3 h-3" />
                  )}
                  {btcRegime.label} ({btcRegime.change24hPct >= 0 ? '+' : ''}
                  {btcRegime.change24hPct}%) · {btcRegime.sessionLabel}
                </span>
              )}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form onSubmit={handleAddCustom} className="flex items-center gap-1">
              <input
                type="text"
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                placeholder="Add pair (e.g. NEAR)"
                aria-label="Add tradeable symbol"
                className={`${ctrlClass} w-36 font-mono uppercase`}
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                title="Add symbol to breakout watchlist"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </form>

            <button
              type="button"
              onClick={() => setShowHeatmap((h) => !h)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                showHeatmap
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
              title="Toggle Breakout Intensity Heatmap overlay across all listed assets"
            >
              <Flame className={`w-3.5 h-3.5 ${showHeatmap ? 'text-amber-500' : ''}`} />
              <span>Breakout Heatmap</span>
            </button>

            <button
              type="button"
              onClick={() => openSetAlertModal()}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                activeAlertCount > 0
                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
              title="Configure push notifications or toast alerts for new breakout levels on your watchlist"
            >
              {activeAlertCount > 0 ? (
                <BellRing className="w-3.5 h-3.5 text-amber-500" />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
              <span>Set Alert{activeAlertCount > 0 ? ` (${activeAlertCount})` : ''}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!filteredSetups.length}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>

            <button
              type="button"
              onClick={runScan}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? `Scanning ${progress.done}/${progress.total}` : 'Scan Levels'}</span>
            </button>
          </div>
        </div>

        {/* Core 5 Quick Monitor Strip (Heatmap-tinted by breakout intensity) */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/80">
          {coreAssets.slice(0, 5).map((asset) => {
            const matches = sizedSetups
              .filter((s) => s.symbol === asset.s)
              .sort((a, b) => {
                if (a.status !== b.status) return a.status === 'BREAKOUT' ? -1 : 1;
                return b.score - a.score;
              });
            const best = matches[0] || null;
            const intensity = best ? computeSetupIntensity(best) : 0;
            const heatCardCls = !best
              ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 hover:border-blue-500/50'
              : best.status === 'BREAKOUT'
                ? best.side === 'LONG'
                  ? 'border-emerald-500/60 bg-emerald-500/12 dark:bg-emerald-500/15 hover:border-emerald-400'
                  : 'border-rose-500/60 bg-rose-500/12 dark:bg-rose-500/15 hover:border-rose-400'
                : 'border-amber-500/50 bg-amber-500/10 dark:bg-amber-500/12 hover:border-amber-400';

            return (
              <div
                key={asset.s}
                onClick={() => {
                  if (best) {
                    focusSetupOnChart(best, true);
                  } else {
                    onSelectSymbol(asset.s, 'bn', '1h', asset.m === 'fut' ? 'fut' : 'spot');
                  }
                }}
                className={`rounded-lg border px-2.5 py-2 cursor-pointer transition-colors ${
                  best && selectedSetup?.id === best.id
                    ? `${heatCardCls} ring-2 ring-blue-500/80`
                    : heatCardCls
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                    {asset.l}
                  </span>
                  <span className="text-[10px] font-mono uppercase text-slate-500 dark:text-slate-400 tabular-nums">
                    {wsLivePrices[asset.s] != null
                      ? fmtSetupPrice(wsLivePrices[asset.s])
                      : best
                        ? `INT ${intensity}`
                        : asset.m === 'fut'
                          ? 'FUT'
                          : 'SPOT'}
                  </span>
                </div>
                {best ? (
                  <div className="mt-1 flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums">
                    <span
                      className={
                        best.status === 'BREAKOUT'
                          ? best.side === 'LONG'
                            ? 'text-emerald-700 dark:text-emerald-300 font-semibold'
                            : 'text-rose-700 dark:text-rose-300 font-semibold'
                          : 'text-amber-700 dark:text-amber-300 font-semibold'
                      }
                    >
                      {best.tf} · {best.status === 'BREAKOUT' ? 'BO' : 'NEAR'} {best.side}
                    </span>
                    <span className="text-slate-700 dark:text-slate-200">
                      {best.rvol.toFixed(1)}x
                    </span>
                  </div>
                ) : (
                  <div className="mt-1 text-[11px] text-slate-400 font-mono truncate">
                    {loading ? 'Scanning…' : 'Consolidating'}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Filters + Lot & Stop-Loss Sizing Bar */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2">
            {/* Search */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter symbol…"
                className={`${ctrlClass} pl-7 w-36`}
              />
            </div>

            {/* Universe Group */}
            <select
              value={universeFilter}
              onChange={(e) => setUniverseFilter(e.target.value as UniverseFilter)}
              aria-label="Asset universe filter"
              className={ctrlClass}
            >
              <option value="all">All Tradeable ({allAssets.length})</option>
              <option value="core">Core 5 (BTC/SOL/XAUT/CRUDE/ZEC)</option>
              <option value="crypto">Main-Board Crypto</option>
              <option value="metal">Metals (Gold/Silver/XPD/Cu)</option>
              <option value="crude">Crude &amp; Energy</option>
            </select>

            {/* Timeframe Selector */}
            <div
              role="group"
              aria-label="Timeframe filter"
              className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5"
            >
              {(['all', ...SCAN_TIMEFRAMES] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTfFilter(t)}
                  className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold cursor-pointer transition-colors ${
                    tfFilter === t
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {t === 'all' ? 'All TF' : t}
                </button>
              ))}
            </div>

            {/* Setup Status */}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              aria-label="Breakout status filter"
              className={ctrlClass}
            >
              <option value="all">Breakouts + Near</option>
              <option value="BREAKOUT">Breakout Confirmed</option>
              <option value="NEAR BREAKOUT">Near Breakout Only</option>
            </select>

            {/* Direction */}
            <select
              value={sideFilter}
              onChange={(e) => setSideFilter(e.target.value as SideFilter)}
              aria-label="Direction filter"
              className={ctrlClass}
            >
              <option value="all">Long + Short</option>
              <option value="LONG">Long Only</option>
              <option value="SHORT">Short Only</option>
            </select>

            {/* Volume Confirmation Toggle */}
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <input
                type="checkbox"
                checked={volConfirmedOnly}
                onChange={(e) => setVolConfirmedOnly(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 text-blue-600"
              />
              <Volume2 className="w-3.5 h-3.5 text-blue-500" />
              <span>Vol Confirmed / Building</span>
            </label>

            {/* Show Historical Breakouts Backtest Toggle */}
            <label
              className={`inline-flex items-center gap-1.5 text-xs cursor-pointer px-2.5 py-1 rounded-lg border transition-colors ${
                showHistoricalBreakouts
                  ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
              }`}
              title="Overlay past detected breakout levels & win/loss outcomes on the chart"
            >
              <input
                type="checkbox"
                checked={showHistoricalBreakouts}
                onChange={(e) => setShowHistoricalBreakouts(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 text-blue-600"
              />
              <History className="w-3.5 h-3.5 text-blue-500" />
              <span>Show Historical Breakouts</span>
            </label>

            {/* Show Win Rate (Last 50 Signals) Toggle */}
            <label
              className={`inline-flex items-center gap-1.5 text-xs cursor-pointer px-2.5 py-1 rounded-lg border transition-colors ${
                showWinRate
                  ? 'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
              }`}
              title="Calculate and display historical win rate for the selected asset based on the last 50 breakout signals"
            >
              <input
                type="checkbox"
                checked={showWinRate}
                onChange={(e) => setShowWinRate(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 text-emerald-600"
              />
              <Award className="w-3.5 h-3.5 text-emerald-500" />
              <span>Show Win Rate</span>
            </label>

            {/* Volatility Alert Filter Toggle */}
            <label
              className={`inline-flex items-center gap-1.5 text-xs cursor-pointer px-2.5 py-1 rounded-lg border transition-colors ${
                volAlertsOnly
                  ? 'border-rose-500 bg-rose-50/80 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-semibold'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
              }`}
              title="Filter setups with active ATR Volatility Spikes or Bollinger Squeezes"
            >
              <input
                type="checkbox"
                checked={volAlertsOnly}
                onChange={(e) => setVolAlertsOnly(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 text-rose-600"
              />
              <Zap className="w-3.5 h-3.5 text-rose-500" />
              <span>Vol Alerts ({summary.volAlertTotal})</span>
            </label>

            {/* Hide Liquidity Sweep Traps */}
            <label
              className={`inline-flex items-center gap-1.5 text-xs cursor-pointer px-2.5 py-1 rounded-lg border transition-colors ${
                hideTraps
                  ? 'border-amber-500 bg-amber-50/80 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-semibold'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
              }`}
              title="Hide setups flagged as Liquidity Sweep traps or high wick rejection risk"
            >
              <input
                type="checkbox"
                checked={hideTraps}
                onChange={(e) => setHideTraps(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 text-amber-600"
              />
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
              <span>Hide Traps</span>
            </label>

            {/* Decision Gate High Conviction Filter */}
            <label
              className={`inline-flex items-center gap-1.5 text-xs cursor-pointer px-2.5 py-1 rounded-lg border transition-colors ${
                highConvictionOnly
                  ? 'border-indigo-500 bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
              }`}
              title="Show only setups with Decision Gate Take Probability ≥ 55%"
            >
              <input
                type="checkbox"
                checked={highConvictionOnly}
                onChange={(e) => setHighConvictionOnly(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 text-indigo-600"
              />
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-500" />
              <span>Take ≥ 55%</span>
            </label>
          </div>

          {/* Broker, Lot Size & Max Risk Cap */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Broker</span>
              <select
                value={activeBroker.id}
                onChange={(e) => handleSwitchBroker(e.target.value)}
                aria-label="Select trading broker"
                className={`${ctrlClass} font-semibold`}
              >
                {brokers.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => setBrokerModalOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              title="Configure broker contract multipliers, margin divisors, and charges"
            >
              <Settings2 className="w-3.5 h-3.5 text-blue-500" />
              <span>Rates / Charges</span>
            </button>

            <label className="inline-flex items-center gap-1.5 ml-1">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Min Lot</span>
              <input
                type="number"
                min="0.001"
                step="0.01"
                value={lotSizeInput}
                onChange={(e) => setLotSizeInput(e.target.value)}
                className={`${ctrlClass} w-20 font-mono tabular-nums font-semibold`}
              />
            </label>
            <div className="inline-flex items-center gap-1">
              {['0.01', '0.05', '0.1', '1'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setLotSizeInput(preset)}
                  className={`px-1.5 py-0.5 rounded text-[11px] font-mono cursor-pointer border ${
                    lotSizeInput === preset
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 font-semibold'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <label className="inline-flex items-center gap-1.5 ml-1">
              <span className="text-slate-500 dark:text-slate-400 font-medium">SL Cap ($)</span>
              <input
                type="number"
                min="0.5"
                step="0.5"
                value={maxRiskInput}
                onChange={(e) => setMaxRiskInput(e.target.value)}
                className={`${ctrlClass} w-16 font-mono tabular-nums font-semibold`}
              />
            </label>
            <span className="text-[11px] font-mono text-slate-400">
              min(${maxRiskUsd.toFixed(0)}, Calc SL)
            </span>
          </div>
        </div>
      </section>

      {/* Live Early Breakout / Breakdown Predictor & Auto-Alarm Console */}
      <EarlyBreakoutRadarBar
        assets={allAssets}
        onSelectSymbol={onSelectSymbol}
        onSimulateSymbol={onSimulateSymbol}
        onToast={onToast}
      />

      {/* Auto-checked Google Drive Alert & Breakout Screenshots */}
      <DriveScreenshotsPanel onToast={onToast} />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="td-card p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Active Breakouts
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {summary.breakouts}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              of {summary.total} setups
            </span>
          </div>
        </div>

        <div className="td-card p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Near Breakout Watch
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
              {summary.nearBreakouts}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              approaching trigger
            </span>
          </div>
        </div>

        <div className="td-card p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Volume Confirmed
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
              {summary.volConfirmed}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              RVOL ≥ 1.25x aligned
            </span>
          </div>
        </div>

        <div
          onClick={() => setVolAlertsOnly((prev) => !prev)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setVolAlertsOnly((prev) => !prev);
            }
          }}
          className={`td-card p-3.5 cursor-pointer transition-colors ${
            volAlertsOnly ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/20' : 'hover:border-rose-500/40'
          }`}
          title="Click to toggle Volatility Alert setups only"
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Volatility Alerts</span>
            <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
          </div>
          <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-2xl font-bold text-rose-600 dark:text-rose-400">
              {summary.volAlertTotal}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {summary.spikeCount} Spike · {summary.squeezeCount} Squeeze
            </span>
          </div>
        </div>
      </div>

      {/* Scanner-Wide Active Volatility Alert Strip */}
      {summary.volAlertTotal > 0 && (
        <div className="td-card px-4 py-2.5 border-rose-500/30 bg-rose-500/5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-semibold">
            <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
            <span>
              Volatility Alert: {summary.spikeCount} ATR Spike{summary.spikeCount === 1 ? '' : 's'} &amp;{' '}
              {summary.squeezeCount} Squeeze{summary.squeezeCount === 1 ? '' : 's'} active
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {summary.topVolAlerts.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => focusSetupOnChart(a, true)}
                className="font-mono text-[11px] px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-500 text-slate-700 dark:text-slate-200 cursor-pointer tabular-nums"
              >
                {a.label} ({a.tf}) ·{' '}
                <span
                  className={
                    a.volatilityRegime === 'EXTREME_SPIKE'
                      ? 'text-rose-600 dark:text-rose-400 font-semibold'
                      : 'text-amber-600 dark:text-amber-400 font-semibold'
                  }
                >
                  {a.volatilityRegime === 'EXTREME_SPIKE'
                    ? `${(a.atrExpansionRatio ?? 1).toFixed(2)}x ATR`
                    : `SQZ ${a.bbWidthPercentile ?? 0}%`}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Breakout Intensity Heatmap Overlay (Docked or Fullscreen Overlay) */}
      <BreakoutHeatmapOverlay
        open={showHeatmap}
        onClose={() => setShowHeatmap(false)}
        assets={heatmapAssets}
        setups={heatmapSetups}
        selectedSetupId={selectedSetup?.id || null}
        loading={loading}
        onSelectSetup={(s, scroll = true) => focusSetupOnChart(s, scroll)}
        onSelectQuietAsset={(asset) =>
          onSelectSymbol(asset.s, 'bn', tfFilter === 'all' ? '1h' : tfFilter, asset.m === 'fut' ? 'fut' : 'spot')
        }
      />

      {/* Dedicated Live Breakout Chart inside this tab */}
      {selectedSetup && (
        <div ref={chartSectionRef}>
          <BreakoutLiveChart
            setup={selectedSetup}
            broker={activeBroker}
            theme={theme}
            maxRiskUsd={maxRiskUsd}
            showHistoricalBreakouts={showHistoricalBreakouts}
            onToggleHistoricalBreakouts={setShowHistoricalBreakouts}
            showWinRate={showWinRate}
            onToggleWinRate={setShowWinRate}
            onVolatilityAlert={(msg) => onToast?.(msg)}
            onOpenMainChart={(s, tf, mkt) => onSelectSymbol(s, 'bn', tf, mkt)}
          />
        </div>
      )}

      {/* Results Table */}
      <section className="td-card overflow-hidden">
        {loading && !sizedSetups.length ? (
          <div className="p-10 text-center space-y-2">
            <RefreshCw className="w-6 h-6 animate-spin text-blue-500 mx-auto" />
            <div className="text-sm font-medium text-slate-700 dark:text-slate-200">
              Scanning multi-timeframe levels &amp; trading volume across {allAssets.length} instruments…
            </div>
            <div className="text-xs font-mono text-slate-400 tabular-nums">
              {progress.done} / {progress.total} feeds checked (5m · 15m · 1h · 4h · 1d)
            </div>
          </div>
        ) : filteredSetups.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              No level breakouts or near-breakout triggers match the active filters.
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Try switching to All TFs, turning off Volume Confirmed Only, or clicking Scan Levels to refresh live candles.
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-3">Asset · Mkt</th>
                  <th className="py-2.5 px-2">TF</th>
                  <th className="py-2.5 px-3">Breakout Level</th>
                  <th className="py-2.5 px-3">Volume Confirm</th>
                  <th className="py-2.5 px-3">Entry &amp; Applied SL ({lotSize} lot)</th>
                  <th className="py-2.5 px-3">Targets (T1 / T2 / T3)</th>
                  <th className="py-2.5 px-3 text-right">Margin / Risk / Return</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredSetups.map((s) => {
                  const isLong = s.side === 'LONG';
                  const isExpanded = expandedId === s.id;
                  const isPlotted = selectedSetup?.id === s.id;
                  const rowIntensity = computeSetupIntensity(s);
                  const rowHeatTint = isPlotted
                    ? 'bg-blue-50/75 dark:bg-blue-950/35'
                    : s.status === 'BREAKOUT'
                      ? isLong
                        ? rowIntensity >= 74
                          ? 'bg-emerald-500/10 dark:bg-emerald-500/12 hover:bg-emerald-500/16'
                          : 'bg-emerald-500/5 dark:bg-emerald-500/6 hover:bg-emerald-500/12'
                        : rowIntensity >= 74
                          ? 'bg-rose-500/10 dark:bg-rose-500/12 hover:bg-rose-500/16'
                          : 'bg-rose-500/5 dark:bg-rose-500/6 hover:bg-rose-500/12'
                      : 'bg-amber-500/5 dark:bg-amber-500/6 hover:bg-amber-500/10';
                  const volColor =
                    s.volumeConfirmation === 'CONFIRMED'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : s.volumeConfirmation === 'BUILDING'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-400';

                  return (
                    <React.Fragment key={s.id}>
                      <tr
                        onClick={() => {
                          focusSetupOnChart(s, false);
                          setExpandedId(isExpanded ? null : s.id);
                        }}
                        className={`cursor-pointer transition-colors ${rowHeatTint}`}
                      >
                        {/* Asset */}
                        <td className="py-2.5 px-3 align-top">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                              {s.label}
                            </span>
                            <span className="text-[10px] font-mono text-slate-400 uppercase">
                              {s.market}
                            </span>
                            {s.core && (
                              <span className="text-[10px] font-mono text-amber-500 font-semibold">
                                ★
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[165px] flex items-center gap-1.5">
                            <span>{s.symbol} · {fmtSetupPrice(s.currentPrice)}</span>
                            {s.volatilityRegime === 'EXTREME_SPIKE' && (
                              <span
                                className="font-mono text-[9px] font-bold text-rose-600 dark:text-rose-400"
                                title={`ATR Spike ${(s.atrExpansionRatio ?? 1).toFixed(2)}x`}
                              >
                                SPIKE
                              </span>
                            )}
                            {s.volatilityRegime === 'SQUEEZE' && (
                              <span
                                className="font-mono text-[9px] font-bold text-amber-600 dark:text-amber-400"
                                title={`BB Squeeze ${s.bbWidthPercentile ?? 0}th pct`}
                              >
                                SQUEEZE
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Timeframe */}
                        <td className="py-2.5 px-2 align-top font-mono font-semibold text-slate-700 dark:text-slate-200">
                          {s.tf}
                        </td>

                        {/* Breakout Level */}
                        <td className="py-2.5 px-3 align-top">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-0.5 font-mono text-[11px] font-bold ${
                                isLong
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {isLong ? (
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              ) : (
                                <ArrowDownRight className="w-3.5 h-3.5" />
                              )}
                              {s.side}
                            </span>
                            <span
                              className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                s.status === 'BREAKOUT'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {s.status === 'BREAKOUT' ? 'BREAKOUT' : 'NEAR'}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300">
                            Lvl {fmtSetupPrice(s.levelPrice)} ({s.distancePct >= 0 ? '+' : ''}
                            {s.distancePct}%) · {s.levelTouches}T
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1 font-mono text-[9.5px] font-semibold">
                            {s.setupPattern === 'BREAK_RETEST' && (
                              <span
                                title={s.patternNote}
                                className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/25"
                              >
                                RETEST OK
                              </span>
                            )}
                            {s.setupPattern === 'LIQUIDITY_SWEEP' && (
                              <span
                                title={s.patternNote}
                                className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30"
                              >
                                SWEEP TRAP
                              </span>
                            )}
                            {s.decisionGate && (
                              <span
                                title={`Quality ${s.decisionGate.setupQuality}/4 · Fakeout ${s.decisionGate.fakeoutScore}/3 · ${s.decisionGate.action}`}
                                className={`px-1.5 py-0.5 rounded border ${
                                  s.decisionGate.takePct >= 60
                                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                                    : s.decisionGate.takePct >= 45
                                      ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25'
                                      : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-400/25'
                                }`}
                              >
                                Gate {s.decisionGate.takePct}% · Fk {s.decisionGate.fakeoutScore}
                              </span>
                            )}
                            {(() => {
                              const guard = evaluateRegimeGuard({
                                symbol: s.symbol,
                                side: s.side,
                                regime: btcRegime,
                              });
                              if (guard.status === 'ALLOW') return null;
                              return (
                                <span
                                  title={guard.reason}
                                  className={`px-1.5 py-0.5 rounded border ${
                                    guard.status === 'BLOCK'
                                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                                      : 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25'
                                  }`}
                                >
                                  {guard.badge}
                                </span>
                              );
                            })()}
                          </div>
                        </td>

                        {/* Volume Confirmation */}
                        <td className="py-2.5 px-3 align-top font-mono tabular-nums">
                          <div className={`font-semibold ${volColor}`}>
                            {s.rvol.toFixed(2)}x RVOL · {s.volumeConfirmation}
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full ${
                                  s.volumeConfirmation === 'CONFIRMED'
                                    ? 'bg-emerald-500'
                                    : s.volumeConfirmation === 'BUILDING'
                                      ? 'bg-amber-500'
                                      : 'bg-slate-400'
                                }`}
                                style={{ width: `${Math.min(100, Math.round((s.rvol / 2.5) * 100))}%` }}
                              />
                            </div>
                            <span>Ramp {s.volRamp.toFixed(2)}x</span>
                          </div>
                        </td>

                        {/* Entry & SL */}
                        <td className="py-2.5 px-3 align-top font-mono tabular-nums">
                          <div className="text-slate-900 dark:text-slate-100 font-semibold">
                            In {fmtSetupPrice(s.entryPrice)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-rose-600 dark:text-rose-400">
                            SL {fmtSetupPrice(s.stopLoss)}{' '}
                            <span className="text-slate-500 dark:text-slate-400">
                              ({s.slMode === 'CAPPED' ? `$${maxRiskUsd} Cap` : 'Calc'})
                            </span>
                          </div>
                        </td>

                        {/* Targets */}
                        <td className="py-2.5 px-3 align-top font-mono tabular-nums text-[11px]">
                          <div className="text-emerald-600 dark:text-emerald-400 font-semibold">
                            T1 {fmtSetupPrice(s.target1)}
                          </div>
                          <div className="text-slate-600 dark:text-slate-300">
                            T2 {fmtSetupPrice(s.target2)} · T3 {fmtSetupPrice(s.target3)}
                          </div>
                        </td>

                        {/* Expected Margin / Risk / Return ($) */}
                        <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums">
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 font-semibold">
                            Mgn ${(s.marginBlockedUsd ?? 0).toFixed(2)}
                            {(s.estChargesUsd ?? 0) > 0 && (
                              <span className="text-slate-400 font-normal ml-1">
                                · Fee ${(s.estChargesUsd ?? 0).toFixed(2)}
                              </span>
                            )}
                          </div>
                          <div className="text-rose-600 dark:text-rose-400 font-semibold mt-0.5">
                            Risk -${s.appliedRiskUsd.toFixed(2)}
                            {s.slMode === 'CAPPED' && (
                              <span className="text-[10px] text-slate-400 font-normal ml-1">
                                (Calc -${s.structuralRiskUsd.toFixed(2)})
                              </span>
                            )}
                          </div>
                          <div className="text-emerald-600 dark:text-emerald-400 font-semibold mt-0.5">
                            T1 +${s.expectedReturnT1Usd.toFixed(2)} · T2 +${s.expectedReturnT2Usd.toFixed(2)}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            R:R 1:{s.riskRewardT1} / 1:{s.riskRewardT2} · Score {s.score}
                          </div>
                        </td>

                        {/* Actions */}
                        <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => void handlePinWatchlistSetup(s, e)}
                              title="Pin to Watchlist"
                              className={`p-1.5 rounded-md border cursor-pointer transition-colors ${
                                watchlistSymSet.has(s.symbol.toUpperCase())
                                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-500'
                                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300'
                              }`}
                            >
                              <Star
                                className={`w-3.5 h-3.5 ${
                                  watchlistSymSet.has(s.symbol.toUpperCase()) ? 'fill-current' : ''
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => void handleAddPortfolioSetup(s, e)}
                              title="Add to Portfolio"
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 cursor-pointer"
                            >
                              <Briefcase className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openSetAlertModal({ symbol: s.symbol, tf: s.tf, side: 'BOTH' });
                              }}
                              title={`Set breakout alert for ${s.symbol}`}
                              className={`p-1.5 rounded-md border cursor-pointer transition-colors ${
                                alertedSymbolSet.has(s.symbol.toUpperCase())
                                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300'
                              }`}
                            >
                              {alertedSymbolSet.has(s.symbol.toUpperCase()) ? (
                                <BellRing className="w-3.5 h-3.5" />
                              ) : (
                                <Bell className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleCopyPlan(s, e)}
                              title="Copy trade setup plan"
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-300 cursor-pointer"
                            >
                              {copiedId === s.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            {onSimulateSymbol && (
                              <button
                                type="button"
                                onClick={(e) => handleSimulateSetup(s, e)}
                                title={`Simulate ${s.side} trade in Paper Simulator`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 text-[11px] font-semibold cursor-pointer"
                              >
                                <Play className="w-3 h-3" />
                                <span>Sim</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                focusSetupOnChart(s, true);
                              }}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                                isPlotted
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-blue-600 hover:bg-blue-700 text-white'
                              }`}
                            >
                              <LineChart className="w-3.5 h-3.5" />
                              <span>{isPlotted ? 'Active' : 'Plot'}</span>
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-slate-50/70 dark:bg-slate-900/50">
                          <td colSpan={8} className="px-4 py-3 text-xs">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 font-mono tabular-nums">
                              <div className="space-y-1">
                                <div className="text-[10px] uppercase tracking-wider text-slate-400 font-sans font-semibold">
                                  Level &amp; Volume Telemetry
                                </div>
                                <div className="text-slate-700 dark:text-slate-200">{s.note}</div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Conviction {s.candleConvictionPct}% · OBV{' '}
                                  {s.obvRising ? 'Accumulating ↑' : 'Distributing ↓'} · ATR(14){' '}
                                  {fmtSetupPrice(s.atr14)}
                                </div>
                              </div>

                              <div className="space-y-1">
                                <div className="text-[10px] uppercase tracking-wider text-slate-400 font-sans font-semibold">
                                  SL Comparison (Min of ${maxRiskUsd.toFixed(2)} vs Calc SL)
                                </div>
                                <div className="text-slate-700 dark:text-slate-200">
                                  Calculated Structural SL: {fmtSetupPrice(s.structuralSlPrice)} (-$
                                  {s.structuralRiskUsd.toFixed(2)})
                                </div>
                                <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                                  Selected SL: {fmtSetupPrice(s.stopLoss)} (-$
                                  {s.appliedRiskUsd.toFixed(2)} ·{' '}
                                  {s.slMode === 'CAPPED'
                                    ? `$${maxRiskUsd.toFixed(2)} Cap is smaller`
                                    : 'Calculated SL is smaller'}
                                  )
                                </div>
                              </div>

                              <div className="space-y-1">
                                <div className="text-[10px] uppercase tracking-wider text-slate-400 font-sans font-semibold">
                                  {s.brokerName || activeBroker.name} · Lot {s.lotSize} Projections
                                </div>
                                <div className="text-slate-700 dark:text-slate-200">
                                  Margin ${(s.marginBlockedUsd ?? 0).toFixed(2)} (Px×lot÷{s.marginDivisor ?? 1}) · Rate $
                                  {s.pointsPerDollarAt001 ?? 1} move = $1 @ 0.01 · Fee ${(s.estChargesUsd ?? 0).toFixed(2)}
                                </div>
                                <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                                  T1 +${s.expectedReturnT1Usd.toFixed(2)} (Net +$
                                  {(s.expectedReturnT1Usd - (s.estChargesUsd ?? 0)).toFixed(2)}) · T2 +$
                                  {s.expectedReturnT2Usd.toFixed(2)} · T3 +$
                                  {s.expectedReturnT3Usd.toFixed(2)}
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <BreakoutAlertModal
        open={alertModalOpen}
        onClose={() => setAlertModalOpen(false)}
        allAssets={allAssets}
        watchlist={watchlist}
        initialSymbol={alertDraftTarget.symbol}
        initialTf={alertDraftTarget.tf}
        initialSide={alertDraftTarget.side}
        rules={alertRules}
        triggerLogs={alertLogs}
        sizedSetups={sizedSetups}
        autoMonitor={autoMonitorAlerts}
        onToggleAutoMonitor={setAutoMonitorAlerts}
        onAddRule={handleAddAlertRule}
        onToggleRule={handleToggleAlertRule}
        onDeleteRule={handleDeleteAlertRule}
        onClearLogs={() => persistAlertLogs([])}
        onAddToWatchlist={handleAddWatchlistTicker}
        onTestAlert={handleTestAlert}
        onJumpToSetup={handleJumpFromAlertLog}
        onToast={onToast}
      />

      <BrokerConfigModal
        open={brokerModalOpen}
        onClose={() => setBrokerModalOpen(false)}
        brokers={brokers}
        activeBrokerId={activeBroker.id}
        onSelectActiveBroker={handleSwitchBroker}
        onSaveBrokers={handleSaveBrokers}
        allAssets={allAssets}
        sizedSetups={sizedSetups}
        onToast={onToast}
      />
    </div>
  );
};
