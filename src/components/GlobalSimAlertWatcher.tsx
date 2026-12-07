import React, { useEffect, useMemo, useRef } from 'react';
import { Candle, FastInfoRow, SimPriceAlert } from '../types';
import { useAppData } from '../contexts/AppDataContext';
import { subscribeMiniTickers } from '../services/binanceWs';
import { findSnapshotQuote } from '../services/liveQuote';
import { loadKlines } from '../services/marketApi';
import { atrArr, emaArr, priceIndicators, rsiArr } from '../utils/indicators';
import { playPriceAlertChime } from '../utils/simAnalytics';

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
              if (al.sound) playPriceAlertChime();
              onToast(
                `Indicator Alert: ${al.symbol} (${entry.tf}) · ${res.detail}${al.label ? ` · ${al.label}` : ''}`
              );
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

  return null;
};
