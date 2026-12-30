import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  ChevronDown,
  ChevronUp,
  LineChart,
  Mail,
  MessageCircle,
  Play,
  Radar,
  RefreshCw,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type { Asset, BreakoutTimeframe, SimPrefillTarget, SymbolSource } from '../types';
import { loadKlines } from '../services/marketApi';
import { subscribeMiniTickers } from '../services/binanceWs';
import { fmtSetupPrice } from '../utils/breakoutScanner';
import { readStorageJson, writeStorageJson } from '../utils/format';
import { playEarlyIgnitionAlarm } from '../utils/sound';
import {
  EarlyBreakoutSignal,
  detectEarlyBreakout,
  updateEarlySignalWithLivePrice,
} from '../utils/earlyBreakoutDetector';
import {
  ExternalAlarmSettings,
  buildWhatsAppShareUrl,
  loadExternalAlarmSettings,
  saveExternalAlarmSettings,
  sendFreeNtfyPush,
  sendGmailAlertEmail,
} from '../services/gmailAlerts';
import { ExternalAlarmModal } from './ExternalAlarmModal';

interface EarlyBreakoutRadarBarProps {
  assets: Asset[];
  onSelectSymbol?: (sym: string, src: SymbolSource, tf?: string, market?: 'spot' | 'fut') => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onToast?: (msg: string) => void;
}

interface EarlyAlarmLogItem {
  id: string;
  symbol: string;
  label: string;
  tf: string;
  direction: 'LONG' | 'SHORT';
  phase: EarlyBreakoutSignal['phase'];
  score: number;
  price: number;
  triggerPrice: number;
  at: number;
}

const ALARM_SETTINGS_KEY = 'trackerdesk-early-alarm-settings-v1';
const ALARM_COOLDOWN_MS = 10 * 60 * 1000; // 10m cooldown per symbol+direction+phase
const EARLY_TFS: BreakoutTimeframe[] = ['5m', '15m', '1h', '4h'];

interface StoredSettings {
  armed: boolean;
  soundOn: boolean;
  minScore: number;
  tf: BreakoutTimeframe;
}

export const EarlyBreakoutRadarBar: React.FC<EarlyBreakoutRadarBarProps> = ({
  assets,
  onSelectSymbol,
  onSimulateSymbol,
  onToast,
}) => {
  const initial = useMemo<StoredSettings>(() => {
    const saved = readStorageJson<Partial<StoredSettings>>(ALARM_SETTINGS_KEY, {});
    return {
      armed: saved.armed !== false,
      soundOn: saved.soundOn !== false,
      minScore: typeof saved.minScore === 'number' ? saved.minScore : 66,
      tf: saved.tf && EARLY_TFS.includes(saved.tf) ? saved.tf : '15m',
    };
  }, []);

  const [armed, setArmed] = useState<boolean>(initial.armed);
  const [soundOn, setSoundOn] = useState<boolean>(initial.soundOn);
  const [minScore, setMinScore] = useState<number>(initial.minScore);
  const [tf, setTf] = useState<BreakoutTimeframe>(initial.tf);
  const [scanning, setScanning] = useState(false);
  const [signals, setSignals] = useState<EarlyBreakoutSignal[]>([]);
  const [alarmLogs, setAlarmLogs] = useState<EarlyAlarmLogItem[]>([]);
  const [showLog, setShowLog] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number>(0);
  const [extSettings, setExtSettings] = useState<ExternalAlarmSettings>(() => loadExternalAlarmSettings());
  const [extModalOpen, setExtModalOpen] = useState(false);

  const cooldownRef = useRef<Map<string, number>>(new Map());
  const armedRef = useRef(armed);
  const soundOnRef = useRef(soundOn);
  const minScoreRef = useRef(minScore);
  const extSettingsRef = useRef(extSettings);
  armedRef.current = armed;
  soundOnRef.current = soundOn;
  minScoreRef.current = minScore;
  extSettingsRef.current = extSettings;

  useEffect(() => {
    writeStorageJson(ALARM_SETTINGS_KEY, { armed, soundOn, minScore, tf });
  }, [armed, soundOn, minScore, tf]);

  const raiseAlarm = useCallback(
    (sig: EarlyBreakoutSignal, reasonTag?: string) => {
      const key = `${sig.symbol}|${sig.tf}|${sig.direction}|${sig.phase}`;
      const now = Date.now();
      const lastAt = cooldownRef.current.get(key) ?? 0;
      if (now - lastAt < ALARM_COOLDOWN_MS) return;
      cooldownRef.current.set(key, now);

      const item: EarlyAlarmLogItem = {
        id: `${key}-${now}`,
        symbol: sig.symbol,
        label: sig.label,
        tf: sig.tf,
        direction: sig.direction,
        phase: sig.phase,
        score: sig.ignitionScore,
        price: sig.currentPrice,
        triggerPrice: sig.triggerPrice,
        at: now,
      };
      setAlarmLogs((prev) => [item, ...prev].slice(0, 25));

      if (!armedRef.current) return;

      if (soundOnRef.current) {
        playEarlyIgnitionAlarm(sig.direction, true);
      }

      const headline =
        sig.phase === 'IGNITING'
          ? `EARLY ${sig.direction === 'LONG' ? 'BREAKOUT' : 'BREAKDOWN'} ALARM: ${sig.label} (${sig.tf}) IGNITING @ ${fmtSetupPrice(sig.currentPrice)}`
          : `PRE-BREAKOUT WARNING: ${sig.label} (${sig.tf}) ${sig.phase} ${sig.direction} · Trigger ${fmtSetupPrice(sig.triggerPrice)} (${sig.ignitionScore}/100)`;

      onToast?.(reasonTag ? `${headline} · ${reasonTag}` : headline);

      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification(`Early ${sig.direction === 'LONG' ? 'Breakout' : 'Breakdown'} — ${sig.label}`, {
            body: `${sig.phase} on ${sig.tf} · Score ${sig.ignitionScore}/100 · Trigger ${fmtSetupPrice(sig.triggerPrice)}`,
            tag: key,
          });
        } catch {
          // ignore notification errors in sandboxed iframes
        }
      }

      // Free external delivery on IGNITING signals (Gmail auto-email & ntfy.sh mobile push)
      const ext = extSettingsRef.current;
      if (sig.phase === 'IGNITING') {
        const msgLines = [
          `${sig.label} (${sig.tf}) — ${sig.phase} ${sig.direction}`,
          `Current Price: ${fmtSetupPrice(sig.currentPrice)}`,
          `Trigger Level: ${fmtSetupPrice(sig.triggerPrice)} (${sig.distancePct >= 0 ? '+' : ''}${sig.distancePct}%)`,
          `Invalidation SL: ${fmtSetupPrice(sig.invalidationPrice)} | Target: ${fmtSetupPrice(sig.targetPrice)}`,
          `Ignition Score: ${sig.ignitionScore}/100 · BB ${sig.bbWidthPctile}p · Vol ${sig.volRamp}×`,
          sig.reasons.length ? `Signals: ${sig.reasons.join(' · ')}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        if (ext.emailEnabled && ext.autoEmailOnIgnition && ext.recipientEmail) {
          void sendGmailAlertEmail({
            to: ext.recipientEmail,
            subject: `[${sig.direction}] ${sig.label} ${sig.tf} Early ${sig.direction === 'LONG' ? 'Breakout' : 'Breakdown'} (${sig.ignitionScore}/100)`,
            bodyText: msgLines,
            dedupeKey: `${sig.symbol}|${sig.direction}`,
          });
        }
        if (ext.ntfyTopic && ext.ntfyTopic.length >= 4) {
          void sendFreeNtfyPush({
            topic: ext.ntfyTopic,
            title: `EARLY ${sig.direction}: ${sig.label} (${sig.tf})`,
            message: `${fmtSetupPrice(sig.currentPrice)} · Trig ${fmtSetupPrice(sig.triggerPrice)} · Score ${sig.ignitionScore}/100`,
            urgent: true,
          });
        }
      }
    },
    [onToast]
  );

  // Deduplicate top liquid pairs (max 18) for snappy low-latency pre-breakout scanning
  const scanAssets = useMemo(() => {
    const seen = new Set<string>();
    const out: Asset[] = [];
    for (const a of assets) {
      const sym = a.s.toUpperCase();
      if (seen.has(sym)) continue;
      seen.add(sym);
      out.push(a);
      if (out.length >= 18) break;
    }
    return out;
  }, [assets]);

  const runEarlyScan = useCallback(async () => {
    if (!scanAssets.length) return;
    setScanning(true);
    try {
      const found: EarlyBreakoutSignal[] = [];
      const batchSize = 6;
      for (let i = 0; i < scanAssets.length; i += batchSize) {
        const chunk = scanAssets.slice(i, i + batchSize);
        const results = await Promise.allSettled(
          chunk.map(async (asset) => {
            const marketParam = asset.m === 'fut' ? 'fut' : 'auto';
            const candles = await loadKlines(asset.s, tf, 90, marketParam);
            if (!candles.length) return null;
            return detectEarlyBreakout({
              symbol: asset.s,
              label: asset.l,
              tf,
              candles,
            });
          })
        );
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value) {
            found.push(r.value);
          }
        }
      }

      found.sort((a, b) => {
        const phaseRank = (p: EarlyBreakoutSignal['phase']) =>
          p === 'IGNITING' ? 3 : p === 'PRESSING' ? 2 : 1;
        if (phaseRank(b.phase) !== phaseRank(a.phase)) {
          return phaseRank(b.phase) - phaseRank(a.phase);
        }
        return b.ignitionScore - a.ignitionScore;
      });

      setSignals(found);
      setLastUpdated(Date.now());

      // Raise immediate alarms for any high-score PRESSING or IGNITING signals
      for (const sig of found) {
        if (
          sig.ignitionScore >= minScoreRef.current &&
          (sig.phase === 'IGNITING' || sig.phase === 'PRESSING')
        ) {
          raiseAlarm(sig);
        }
      }
    } finally {
      setScanning(false);
    }
  }, [scanAssets, tf, raiseAlarm]);

  // Initial scan & periodic background refresh (respects document.hidden)
  useEffect(() => {
    void runEarlyScan();
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void runEarlyScan();
    }, 45_000);
    return () => window.clearInterval(id);
  }, [runEarlyScan]);

  // Real-time Binance WebSocket tick acceleration: catch ignition BEFORE candle closes!
  useEffect(() => {
    if (!signals.length) return;
    return subscribeMiniTickers((tickMap) => {
      setSignals((prev) => {
        let changed = false;
        const next = prev.map((sig) => {
          const tick = tickMap.get(sig.symbol);
          if (!tick || !(tick.price > 0) || tick.price === sig.currentPrice) return sig;
          const updated = updateEarlySignalWithLivePrice(sig, tick.price);
          if (
            updated.phase === 'IGNITING' &&
            sig.phase !== 'IGNITING' &&
            updated.ignitionScore >= Math.max(58, minScoreRef.current - 6)
          ) {
            raiseAlarm(updated, 'Live Tick Cross');
          }
          changed = true;
          return updated;
        });
        return changed ? next : prev;
      });
    });
  }, [signals.length, raiseAlarm]);

  const enableBrowserPush = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      onToast?.('Browser push notifications are not supported here; sound + toast alarms are active.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      onToast?.(
        perm === 'granted'
          ? 'Browser push alarms enabled for Early Breakouts.'
          : 'Browser notifications blocked — using in-app chime + toast alarms.'
      );
    } catch {
      onToast?.('Unable to request browser notifications in this window.');
    }
  };

  const visibleSignals = useMemo(
    () => signals.filter((s) => s.ignitionScore >= Math.max(48, minScore - 14)).slice(0, 8),
    [signals, minScore]
  );
  const ignitingCount = visibleSignals.filter((s) => s.phase === 'IGNITING').length;

  return (
    <section
      className={`td-card p-3 space-y-2.5 border transition-colors ${
        ignitingCount > 0 && armed
          ? 'border-amber-500/60 bg-amber-500/[0.04]'
          : 'border-[var(--line)]'
      }`}
    >
      {/* Top Control Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`h-7 w-7 rounded-lg flex items-center justify-center border shrink-0 ${
              ignitingCount > 0 && armed
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-600 dark:text-amber-400 animate-pulse'
                : armed
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-500/10 border-[var(--line)] text-slate-500'
            }`}
          >
            <Radar className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-100">
                Early Breakout / Breakdown Alarm
              </span>
              {ignitingCount > 0 && (
                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 inline-flex items-center gap-1">
                  <Zap className="w-3 h-3" />
                  {ignitingCount} IGNITING
                </span>
              )}
              {lastUpdated > 0 && (
                <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  Live tick + {tf} scan · {new Date(lastUpdated).toLocaleTimeString()}
                </span>
              )}
            </div>
            <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
              Predicts moves before the breakout candle closes using BB squeeze, ascending/descending pressure, volume ramp &amp; live tick triggers.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <select
            value={tf}
            onChange={(e) => setTf(e.target.value as BreakoutTimeframe)}
            aria-label="Early detector timeframe"
            className="px-2 py-1 rounded-md border border-[var(--line)] bg-white dark:bg-slate-900 font-mono font-semibold text-slate-700 dark:text-slate-200"
          >
            {EARLY_TFS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={minScore}
            onChange={(e) => setMinScore(Number(e.target.value))}
            aria-label="Alarm sensitivity"
            className="px-2 py-1 rounded-md border border-[var(--line)] bg-white dark:bg-slate-900 font-mono font-semibold text-slate-700 dark:text-slate-200"
          >
            <option value={58}>Alarm ≥ 58</option>
            <option value={66}>Alarm ≥ 66</option>
            <option value={74}>Alarm ≥ 74</option>
          </select>

          <button
            type="button"
            onClick={() => setSoundOn((s) => !s)}
            title={soundOn ? 'Mute early alarm chime' : 'Unmute early alarm chime'}
            className={`p-1.5 rounded-md border cursor-pointer ${
              soundOn
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'border-[var(--line)] text-slate-400'
            }`}
          >
            {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={enableBrowserPush}
            title="Enable browser desktop push notification"
            className="px-2 py-1 rounded-md border border-[var(--line)] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer font-medium inline-flex items-center gap-1"
          >
            <Bell className="w-3 h-3" />
            <span>Push</span>
          </button>

          <button
            type="button"
            onClick={() => setExtModalOpen(true)}
            title="Configure free Gmail email, ntfy phone push & WhatsApp 1-click alert sharing"
            className={`px-2 py-1 rounded-md border cursor-pointer font-medium inline-flex items-center gap-1 ${
              (extSettings.emailEnabled && extSettings.autoEmailOnIgnition) || extSettings.ntfyTopic
                ? 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                : 'border-[var(--line)] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Mail className="w-3 h-3" />
            <span>Email / WA</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setArmed((a) => !a);
              onToast?.(!armed ? 'Early Breakout Alarm ARMED' : 'Early Breakout Alarm disarmed');
            }}
            className={`px-2.5 py-1 rounded-md border font-bold cursor-pointer inline-flex items-center gap-1 transition-colors ${
              armed
                ? 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700'
                : 'border-[var(--line)] bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
            }`}
          >
            {armed ? <BellRing className="w-3 h-3" /> : <BellOff className="w-3 h-3" />}
            <span>{armed ? 'ARMED' : 'PAUSED'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              playEarlyIgnitionAlarm('LONG', true);
              onToast?.('Test alarm chime triggered (Rising = LONG, Descending = SHORT).');
            }}
            className="px-2 py-1 rounded-md border border-[var(--line)] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer font-medium"
            title="Test alarm sound"
          >
            Test
          </button>

          <button
            type="button"
            onClick={() => void runEarlyScan()}
            disabled={scanning}
            className="px-2 py-1 rounded-md border border-[var(--line)] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer inline-flex items-center gap-1"
          >
            <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
          </button>

          {alarmLogs.length > 0 && (
            <button
              type="button"
              onClick={() => setShowLog((v) => !v)}
              className="px-2 py-1 rounded-md border border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-mono font-semibold cursor-pointer inline-flex items-center gap-1"
            >
              <span>Log ({alarmLogs.length})</span>
              {showLog ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          )}
        </div>
      </div>

      {/* Live Pre-Breakout / Ignition Cards */}
      {visibleSignals.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--line)] px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">
          {scanning
            ? `Scanning ${scanAssets.length} assets on ${tf} for volatility compression & pre-breakout pressure…`
            : 'No coins tightly coiling near trigger levels right now. Alarm stays armed and checks live ticks automatically.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {visibleSignals.map((sig) => {
            const isLong = sig.direction === 'LONG';
            const isIgniting = sig.phase === 'IGNITING';
            const isPressing = sig.phase === 'PRESSING';
            const cardCls = isIgniting
              ? isLong
                ? 'border-emerald-500/70 bg-emerald-500/12 dark:bg-emerald-500/15'
                : 'border-rose-500/70 bg-rose-500/12 dark:bg-rose-500/15'
              : isPressing
                ? 'border-amber-500/50 bg-amber-500/[0.07]'
                : 'border-[var(--line)] bg-white/60 dark:bg-slate-900/50';

            return (
              <div
                key={sig.id}
                className={`rounded-lg border p-2.5 space-y-1.5 transition-colors ${cardCls}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono font-black text-xs text-slate-900 dark:text-white truncate">
                      {sig.label}
                    </span>
                    <span
                      className={`font-mono text-[9.5px] font-bold px-1.5 py-0.5 rounded ${
                        isLong
                          ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-500/20 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {sig.phase === 'IGNITING' ? '⚡ ' : ''}
                      {isLong ? '↑' : '↓'} {sig.phase}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-black tabular-nums text-slate-900 dark:text-slate-100">
                    {sig.ignitionScore}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[10.5px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span>Trig {fmtSetupPrice(sig.triggerPrice)}</span>
                  <span
                    className={
                      sig.distancePct >= 0
                        ? isLong
                          ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                          : 'text-rose-600 dark:text-rose-400 font-bold'
                        : 'text-slate-500'
                    }
                  >
                    {sig.distancePct >= 0 ? `+${sig.distancePct}%` : `${sig.distancePct}%`}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-[9.5px] font-mono text-slate-500 dark:text-slate-400">
                  <span>BB {sig.bbWidthPctile}p</span>
                  <span>ATR {sig.atrRatio}×</span>
                  <span>Vol {sig.volRamp}×</span>
                </div>

                {sig.reasons.length > 0 && (
                  <div className="text-[10px] text-slate-600 dark:text-slate-300 truncate" title={sig.reasons.join(' · ')}>
                    {sig.reasons[0]}
                  </div>
                )}

                <div className="flex items-center gap-1 pt-0.5">
                  {onSelectSymbol && (
                    <button
                      type="button"
                      onClick={() => onSelectSymbol(sig.symbol, 'bn', sig.tf, 'fut')}
                      className="flex-1 inline-flex items-center justify-center gap-1 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-semibold cursor-pointer"
                    >
                      <LineChart className="w-3 h-3" />
                      Chart
                    </button>
                  )}
                  {onSimulateSymbol && (
                    <button
                      type="button"
                      onClick={() =>
                        onSimulateSymbol({
                          sym: sig.symbol,
                          src: 'bn',
                          side: sig.direction,
                          entryPrice: sig.currentPrice,
                          stopLoss: sig.invalidationPrice,
                          takeProfit: sig.targetPrice,
                          mode: 'replace',
                        })
                      }
                      className="flex-1 inline-flex items-center justify-center gap-1 py-1 rounded border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 text-[10px] font-semibold cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      Sim
                    </button>
                  )}
                  <a
                    href={buildWhatsAppShareUrl(
                      `EARLY ${sig.direction === 'LONG' ? 'BREAKOUT' : 'BREAKDOWN'}: ${sig.label} (${sig.tf}) ${sig.phase}\nPrice: ${fmtSetupPrice(sig.currentPrice)} | Trigger: ${fmtSetupPrice(sig.triggerPrice)} (${sig.distancePct >= 0 ? '+' : ''}${sig.distancePct}%)\nSL: ${fmtSetupPrice(sig.invalidationPrice)} | Target: ${fmtSetupPrice(sig.targetPrice)}\nScore: ${sig.ignitionScore}/100`,
                      extSettings.whatsappPhone
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Share this signal to WhatsApp (free)"
                    className="inline-flex items-center justify-center px-2 py-1 rounded border border-green-500/35 bg-green-500/10 text-green-700 dark:text-green-300 hover:bg-green-500/20 text-[10px] font-semibold"
                  >
                    <MessageCircle className="w-3 h-3" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Collapsible Alarm Trigger History */}
      {showLog && alarmLogs.length > 0 && (
        <div className="rounded-lg border border-[var(--line)] bg-white/70 dark:bg-slate-950/50 px-2.5 py-1.5 max-h-36 overflow-y-auto">
          <div className="space-y-1 text-[10.5px] font-mono tabular-nums">
            {alarmLogs.map((log) => (
              <div key={log.id} className="flex items-center justify-between gap-2 border-b border-[var(--line)] last:border-b-0 py-0.5">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-slate-400">{new Date(log.at).toLocaleTimeString()}</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100">{log.label}</span>
                  <span
                    className={`font-bold ${
                      log.direction === 'LONG'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {log.phase} {log.direction}
                  </span>
                </div>
                <span className="text-slate-500 shrink-0">
                  {fmtSetupPrice(log.price)} · Trig {fmtSetupPrice(log.triggerPrice)} · {log.score}/100
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <ExternalAlarmModal
        open={extModalOpen}
        settings={extSettings}
        onClose={() => setExtModalOpen(false)}
        onSave={(next) => {
          setExtSettings(next);
          saveExternalAlarmSettings(next);
        }}
        onToast={onToast}
      />
    </section>
  );
};
