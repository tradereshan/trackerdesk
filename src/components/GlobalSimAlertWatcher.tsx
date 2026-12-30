import React, { useEffect, useMemo, useRef } from 'react';
import { Candle, FastInfoRow, SimPriceAlert } from '../types';
import { useAppData } from '../contexts/AppDataContext';
import { subscribeMiniTickers } from '../services/binanceWs';
import { findSnapshotQuote } from '../services/liveQuote';
import { loadKlines } from '../services/marketApi';
import { atrArr, emaArr, priceIndicators, rsiArr } from '../utils/indicators';
import { playPriceAlertChime } from '../utils/simAnalytics';
import { evaluateLocalSignalDecision } from '../utils/signalDecisionEngine';
import { resolveLedgerWithPrices } from '../utils/signalLedger';
import { detectEarlyBreakout } from '../utils/earlyBreakoutDetector';
import { playEarlyIgnitionAlarm } from '../utils/sound';
import {
  loadExternalAlarmSettings,
  sendFreeNtfyPush,
  sendGmailAlertEmail,
} from '../services/gmailAlerts';

interface GlobalSimAlertWatcherProps {
  snapshotRows: FastInfoRow[];
  onToast: (msg: string) => void;
}

function evaluateTechnicalRule(
  al: SimPriceAlert,
  candles: Candle[]
): { triggered: boolean; detail: string } {
  const kind = al.conditionKind || 'PRICE';
  if (candles.length < 55 || kind === 'PRICE') {
    return { triggered: false, detail: '' };
  }
  const n = candles.length;
  const last = candles[n - 1];
  const prev = candles[n - 2];

  if (kind === 'RSI_ABOVE' || kind === 'RSI_BELOW') {
    const r = rsiArr(candles, 14);
    const val = r[n - 1];
    const th = al.threshold ?? (kind === 'RSI_ABOVE' ? 70 : 30);
    if (!Number.isFinite(val)) return { triggered: false, detail: '' };
    const hit = kind === 'RSI_ABOVE' ? val >= th : val <= th;
    return {
      triggered: hit,
      detail: `RSI(14) = ${val.toFixed(1)} (${kind === 'RSI_ABOVE' ? '≥' : '≤'} ${th})`,
    };
  }

  if (kind === 'EMA_GOLDEN' || kind === 'EMA_DEATH') {
    const closes = candles.map((c) => c.c);
    const e20 = emaArr(closes, 20);
    const e50 = emaArr(closes, 50);
    const curBull = e20[n - 1] > e50[n - 1];
    const prevBull = e20[n - 2] > e50[n - 2];
    const curBear = e20[n - 1] < e50[n - 1];
    const prevBear = e20[n - 2] < e50[n - 2];
    if (kind === 'EMA_GOLDEN' && curBull && !prevBull) {
      return { triggered: true, detail: `EMA 20 crossed above EMA 50 @ ${last.c}` };
    }
    if (kind === 'EMA_DEATH' && curBear && !prevBear) {
      return { triggered: true, detail: `EMA 20 crossed below EMA 50 @ ${last.c}` };
    }
    return { triggered: false, detail: '' };
  }

  if (kind === 'SUPERTREND_BULL' || kind === 'SUPERTREND_BEAR') {
    const closes = candles.map((c) => c.c);
    const atr = atrArr(candles, 14);
    const e20 = emaArr(closes, 20);
    const pi = priceIndicators(candles, { atr, e20 });
    const dirNow = pi.superDir[n - 1];
    const dirPrev = pi.superDir[n - 2];
    if (kind === 'SUPERTREND_BULL' && dirNow === 1 && dirPrev !== 1) {
      return { triggered: true, detail: `Supertrend flipped bullish @ ${last.c}` };
    }
    if (kind === 'SUPERTREND_BEAR' && dirNow === -1 && dirPrev !== -1) {
      return { triggered: true, detail: `Supertrend flipped bearish @ ${last.c}` };
    }
    return { triggered: false, detail: '' };
  }

  if (kind === 'VOL_SPIKE') {
    const mult = al.threshold ?? 2.5;
    let sumVol = 0;
    const start = Math.max(0, n - 21);
    const count = n - 1 - start;
    if (count <= 0) return { triggered: false, detail: '' };
    for (let i = start; i < n - 1; i++) sumVol += candles[i].v;
    const avgVol = sumVol / count;
    if (avgVol <= 0 || !prev) return { triggered: false, detail: '' };
    const ratio = last.v / avgVol;
    return {
      triggered: ratio >= mult,
      detail: `Volume ${ratio.toFixed(1)}× 20-bar avg (${last.c})`,
    };
  }

  // Helper: 20-bar avg volume & recent swing high/low excluding current bar
  const vStart = Math.max(0, n - 21);
  let vSum = 0;
  let vCnt = 0;
  let swingHigh = -Infinity;
  let swingLow = Infinity;
  for (let i = vStart; i < n - 1; i++) {
    vSum += candles[i].v;
    vCnt++;
    if (candles[i].h > swingHigh) swingHigh = candles[i].h;
    if (candles[i].l < swingLow) swingLow = candles[i].l;
  }
  const avgVol20 = vCnt > 0 ? vSum / vCnt : 0;
  const rvol = avgVol20 > 0 ? last.v / avgVol20 : 1;
  const barRange = Math.max(1e-12, last.h - last.l);
  const upperWick = (last.h - Math.max(last.o, last.c)) / barRange;
  const lowerWick = (Math.min(last.o, last.c) - last.l) / barRange;

  if (kind === 'BREAKOUT_CONFIRMED_LONG') {
    const minRvol = al.threshold ?? 1.25;
    const hit = last.c > swingHigh && prev.c <= swingHigh && rvol >= minRvol;
    return {
      triggered: hit,
      detail: `Confirmed LONG breakout close ${last.c} > ${swingHigh.toPrecision(6)} · RVOL ${rvol.toFixed(2)}x`,
    };
  }
  if (kind === 'BREAKOUT_CONFIRMED_SHORT') {
    const minRvol = al.threshold ?? 1.25;
    const hit = last.c < swingLow && prev.c >= swingLow && rvol >= minRvol;
    return {
      triggered: hit,
      detail: `Confirmed SHORT breakdown close ${last.c} < ${swingLow.toPrecision(6)} · RVOL ${rvol.toFixed(2)}x`,
    };
  }

  if (kind === 'RETEST_BOUNCE_LONG') {
    const priorBreak = candles.slice(Math.max(0, n - 8), n - 1).some((b) => b.c > swingHigh * 1.0005);
    const retest = priorBreak && last.l <= swingHigh * 1.004 && last.c > swingHigh && last.c >= last.o;
    return {
      triggered: retest,
      detail: `Break & retest bounce LONG above ${swingHigh.toPrecision(6)} @ ${last.c}`,
    };
  }
  if (kind === 'RETEST_BOUNCE_SHORT') {
    const priorBreak = candles.slice(Math.max(0, n - 8), n - 1).some((b) => b.c < swingLow * 0.9995);
    const retest = priorBreak && last.h >= swingLow * 0.996 && last.c < swingLow && last.c <= last.o;
    return {
      triggered: retest,
      detail: `Break & retest rejection SHORT below ${swingLow.toPrecision(6)} @ ${last.c}`,
    };
  }

  if (kind === 'LIQUIDITY_SWEEP_LONG') {
    const swept = last.l < swingLow * 0.999 && last.c > swingLow && lowerWick >= 0.4;
    return {
      triggered: swept,
      detail: `Bullish liquidity sweep reclaim of ${swingLow.toPrecision(6)} (wick ${(lowerWick * 100).toFixed(0)}%)`,
    };
  }
  if (kind === 'LIQUIDITY_SWEEP_SHORT') {
    const swept = last.h > swingHigh * 1.001 && last.c < swingHigh && upperWick >= 0.4;
    return {
      triggered: swept,
      detail: `Bearish liquidity sweep reject above ${swingHigh.toPrecision(6)} (wick ${(upperWick * 100).toFixed(0)}%)`,
    };
  }

  if (kind === 'DECISION_LONG' || kind === 'DECISION_SHORT') {
    const minTakePct = al.threshold ?? 60;
    const closes = candles.map((c) => c.c);
    const e20 = emaArr(closes, 20)[n - 1];
    const e50 = emaArr(closes, 50)[n - 1];
    const rNow = rsiArr(candles, 14)[n - 1] ?? 50;
    const isLongRule = kind === 'DECISION_LONG';
    const dirSign = isLongRule ? 1 : -1;
    const emaScore = last.c > e20 && e20 > e50 ? 68 : last.c < e20 && e20 < e50 ? -68 : 0;
    const rsiScore = Math.max(-75, Math.min(75, (rNow - 50) * 3));
    const flowScore = Math.max(-65, Math.min(65, (rvol - 1) * 65 * (last.c >= last.o ? 1 : -1)));
    const comp = Math.round(emaScore * 0.45 + rsiScore * 0.3 + flowScore * 0.25);
    const gate = evaluateLocalSignalDecision({
      symbol: al.symbol,
      tf: al.tf || '1h',
      horizon: 'short',
      horizonLabel: al.tf || '1h',
      currentPrice: last.c,
      regime: Math.abs(emaScore) > 40 ? (emaScore > 0 ? 'Trending Bull' : 'Trending Bear') : 'Range / Chop',
      bias: comp >= 12 ? 'BULLISH' : comp <= -12 ? 'BEARISH' : 'NEUTRAL',
      confidencePct: Math.min(88, 45 + Math.round(Math.abs(comp) * 0.55)),
      compositeScore: comp,
      factors: [
        { name: 'EMA Trend', category: 'trend', score: emaScore, weight: 40, signal: emaScore > 10 ? 'Bullish' : emaScore < -10 ? 'Bearish' : 'Neutral', detail: '' },
        { name: 'RSI Mom', category: 'flow', score: rsiScore, weight: 30, signal: rsiScore > 10 ? 'Bullish' : rsiScore < -10 ? 'Bearish' : 'Neutral', detail: '' },
        { name: 'Vol Flow', category: 'pattern', score: flowScore, weight: 30, signal: flowScore > 10 ? 'Bullish' : flowScore < -10 ? 'Bearish' : 'Neutral', detail: '' },
      ],
    });
    const takePct = Math.round(gate.decisions.takeSignal.probability * 100);
    const aligned = isLongRule
      ? comp >= 18 && dirSign * emaScore > 0
      : comp <= -18 && dirSign * emaScore > 0;
    return {
      triggered: aligned && takePct >= minTakePct,
      detail: `Decision Gate ${isLongRule ? 'LONG' : 'SHORT'} Take ${takePct}% (≥${minTakePct}%) · Fakeout ${gate.decisions.fakeoutRisk.score.toFixed(1)}/3`,
    };
  }

  if (kind === 'EARLY_BREAKOUT_LONG' || kind === 'EARLY_BREAKDOWN_SHORT') {
    const minScore = al.threshold ?? 66;
    const wantDir = kind === 'EARLY_BREAKOUT_LONG' ? 'LONG' : 'SHORT';
    const sig = detectEarlyBreakout({
      symbol: al.symbol,
      tf: al.tf || '15m',
      candles,
    });
    if (
      sig &&
      sig.direction === wantDir &&
      sig.ignitionScore >= minScore &&
      (sig.phase === 'IGNITING' || sig.phase === 'PRESSING')
    ) {
      return {
        triggered: true,
        detail: `EARLY ${wantDir === 'LONG' ? 'BREAKOUT' : 'BREAKDOWN'} ${sig.phase} (${sig.ignitionScore}/100) · Trig ${sig.triggerPrice}`,
      };
    }
    return { triggered: false, detail: '' };
  }

  return { triggered: false, detail: '' };
}

export const GlobalSimAlertWatcher: React.FC<GlobalSimAlertWatcherProps> = ({
  snapshotRows,
  onToast,
}) => {
  const { simAlerts, triggerSimAlert } = useAppData();
  const firingRef = useRef<Set<string>>(new Set());

  const activeAlerts = useMemo(() => simAlerts.filter((a) => a.active), [simAlerts]);
  const activePriceAlerts = useMemo(
    () => activeAlerts.filter((a) => (a.conditionKind || 'PRICE') === 'PRICE' && a.targetPrice > 0),
    [activeAlerts]
  );
  const activeIndicatorAlerts = useMemo(
    () => activeAlerts.filter((a) => a.conditionKind && a.conditionKind !== 'PRICE'),
    [activeAlerts]
  );

  // Check snapshot quotes (NSE / Yahoo / Macro) for PRICE alerts
  useEffect(() => {
    if (!activePriceAlerts.length || !snapshotRows.length) return;
    for (const al of activePriceAlerts) {
      if (firingRef.current.has(al.id)) continue;
      const snap = findSnapshotQuote(al.symbol, al.source, snapshotRows);
      if (!snap || snap.price <= 0) continue;
      const hit =
        al.direction === 'ABOVE' ? snap.price >= al.targetPrice : snap.price <= al.targetPrice;
      if (!hit) continue;
      firingRef.current.add(al.id);
      if (al.sound) playPriceAlertChime();
      onToast(
        `Price Alert: ${al.symbol} hit ${snap.price} (${al.direction === 'ABOVE' ? '≥' : '≤'} ${al.targetPrice}${al.label ? ` · ${al.label}` : ''})`
      );
      triggerSimAlert(al.id)
        .catch(() => undefined)
        .finally(() => firingRef.current.delete(al.id));
    }
  }, [activePriceAlerts, snapshotRows, triggerSimAlert, onToast]);

  // Check live Binance WebSocket stream for PRICE alerts
  const hasActiveBnPrice = useMemo(
    () => activePriceAlerts.some((a) => a.source === 'bn'),
    [activePriceAlerts]
  );

  useEffect(() => {
    if (!hasActiveBnPrice) return;
    return subscribeMiniTickers((map) => {
      for (const al of activePriceAlerts) {
        if (al.source !== 'bn' || firingRef.current.has(al.id)) continue;
        const tick = map.get(al.symbol.toUpperCase());
        if (!tick || tick.price <= 0) continue;
        const hit =
          al.direction === 'ABOVE' ? tick.price >= al.targetPrice : tick.price <= al.targetPrice;
        if (!hit) continue;
        firingRef.current.add(al.id);
        if (al.sound) playPriceAlertChime();
        onToast(
          `Price Alert: ${al.symbol} hit ${tick.price} (${al.direction === 'ABOVE' ? '≥' : '≤'} ${al.targetPrice}${al.label ? ` · ${al.label}` : ''})`
        );
        triggerSimAlert(al.id)
          .catch(() => undefined)
          .finally(() => firingRef.current.delete(al.id));
      }
    });
  }, [hasActiveBnPrice, activePriceAlerts, triggerSimAlert, onToast]);

  // Periodic background technical evaluator for Indicator & Signal Alerts
  useEffect(() => {
    if (!activeIndicatorAlerts.length) return;
    let cancelled = false;
    let lastCheckedAt = 0;

    const runCheck = async (force = false) => {
      if (cancelled || (!force && typeof document !== 'undefined' && document.hidden)) return;
      lastCheckedAt = Date.now();
      const grouped = new Map<string, { sym: string; src: 'bn' | 'yf' | 'nse'; tf: string; list: SimPriceAlert[] }>();
      for (const al of activeIndicatorAlerts) {
        if (firingRef.current.has(al.id)) continue;
        const tf = al.tf || '1h';
        const key = `${al.source}:${al.symbol.toUpperCase()}:${tf}`;
        const existing = grouped.get(key);
        if (existing) {
          existing.list.push(al);
        } else {
          grouped.set(key, {
            sym: al.symbol.toUpperCase(),
            src: al.source,
            tf,
            list: [al],
          });
        }
      }

      await Promise.allSettled(
        Array.from(grouped.values()).map(async (entry) => {
          if (cancelled) return;
          try {
            const marketParam = entry.src === 'bn' ? 'auto' : entry.src;
            const candles = await loadKlines(entry.sym, entry.tf, 120, marketParam);
            if (cancelled || !candles.length) return;
            for (const al of entry.list) {
              if (firingRef.current.has(al.id)) continue;
              const res = evaluateTechnicalRule(al, candles);
              if (!res.triggered) continue;
              firingRef.current.add(al.id);
              if (al.sound) {
                if (al.conditionKind === 'EARLY_BREAKOUT_LONG') {
                  playEarlyIgnitionAlarm('LONG');
                } else if (al.conditionKind === 'EARLY_BREAKDOWN_SHORT') {
                  playEarlyIgnitionAlarm('SHORT');
                } else {
                  playPriceAlertChime();
                }
              }
              onToast(
                `Indicator Alert: ${al.symbol} (${entry.tf}) · ${res.detail}${al.label ? ` · ${al.label}` : ''}`
              );
              const ext = loadExternalAlarmSettings();
              if (ext.emailEnabled && ext.autoEmailOnIgnition && ext.recipientEmail) {
                void sendGmailAlertEmail({
                  to: ext.recipientEmail,
                  subject: `[Alert] ${al.symbol} (${entry.tf}) — ${al.conditionKind}`,
                  bodyText: `${al.symbol} (${entry.tf})\n${res.detail}${al.label ? `\nNote: ${al.label}` : ''}\nTime: ${new Date().toLocaleString()}`,
                  dedupeKey: `${al.symbol}|${al.conditionKind}`,
                });
              }
              if (ext.ntfyTopic && ext.ntfyTopic.length >= 4) {
                void sendFreeNtfyPush({
                  topic: ext.ntfyTopic,
                  title: `${al.symbol} (${entry.tf}) Alert`,
                  message: res.detail,
                  urgent:
                    al.conditionKind === 'EARLY_BREAKOUT_LONG' ||
                    al.conditionKind === 'EARLY_BREAKDOWN_SHORT',
                });
              }
              triggerSimAlert(al.id)
                .catch(() => undefined)
                .finally(() => firingRef.current.delete(al.id));
            }
          } catch {
            // ignore transient network errors during background poll
          }
        })
      );
    };

    runCheck(true);
    const id = window.setInterval(() => runCheck(false), 30000);
    const onVis = () => {
      if (!document.hidden && Date.now() - lastCheckedAt >= 28000) {
        void runCheck(false);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [activeIndicatorAlerts, triggerSimAlert, onToast]);

  const lastLedgerResolveRef = useRef(0);
  // Passively track open Signal Ledger entries against live snapshot prices
  useEffect(() => {
    if (!snapshotRows.length) return;
    const now = Date.now();
    if (now - lastLedgerResolveRef.current < 15000) return;
    lastLedgerResolveRef.current = now;
    const map: Record<string, number> = {};
    for (const r of snapshotRows) {
      const px = Number(r.price);
      if (r.symbol && Number.isFinite(px) && px > 0) {
        map[r.symbol.toUpperCase()] = px;
      }
    }
    resolveLedgerWithPrices(map);
  }, [snapshotRows]);

  return null;
};
