import { Candle } from '../types';
import { MK } from './marketApi';
import { candleClusterStore } from './candleClusterStream';

export interface MiniTickerEntry {
  symbol: string;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  quoteVol24h: number;
  chgPct24h: number;
  market: 'spot' | 'fut';
  eventTime: number;
}

export interface MiniTickerSnapshot {
  spot: ReadonlyMap<string, MiniTickerEntry>;
  fut: ReadonlyMap<string, MiniTickerEntry>;
  get: (symbol: string, preferredMarket?: 'spot' | 'fut') => MiniTickerEntry | undefined;
}

type MiniTickerListener = (snap: MiniTickerSnapshot) => void;

const spotTickers = new Map<string, MiniTickerEntry>();
const futTickers = new Map<string, MiniTickerEntry>();
const listeners = new Set<MiniTickerListener>();

const snapshotView: MiniTickerSnapshot = {
  spot: spotTickers,
  fut: futTickers,
  get(symbol: string, preferredMarket?: 'spot' | 'fut') {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return undefined;
    if (preferredMarket === 'fut') {
      return futTickers.get(clean) || spotTickers.get(clean);
    }
    return spotTickers.get(clean) || futTickers.get(clean);
  },
};

let spotWs: WebSocket | null = null;
let futWs: WebSocket | null = null;
let spotReconTimer: ReturnType<typeof setTimeout> | null = null;
let futReconTimer: ReturnType<typeof setTimeout> | null = null;
let spotAttempts = 0;
let futAttempts = 0;
let batchFlushTimer: ReturnType<typeof setTimeout> | null = null;
let pendingHiddenNotify = false;
let running = false;

function scheduleMiniTickerNotify() {
  if (typeof document !== 'undefined' && document.hidden) {
    pendingHiddenNotify = true;
    return;
  }
  if (batchFlushTimer !== null) return;
  batchFlushTimer = setTimeout(() => {
    batchFlushTimer = null;
    if (!listeners.size) return;
    if (typeof document !== 'undefined' && document.hidden) {
      pendingHiddenNotify = true;
      return;
    }
    pendingHiddenNotify = false;
    for (const cb of listeners) {
      try {
        cb(snapshotView);
      } catch {
        // isolate subscriber failures
      }
    }
  }, 220);
}

const onHubVisibilityChange = () => {
  if (typeof document !== 'undefined' && !document.hidden && pendingHiddenNotify && running && listeners.size > 0) {
    pendingHiddenNotify = false;
    scheduleMiniTickerNotify();
  }
};

function handleMiniTickerPayload(market: 'spot' | 'fut', raw: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  const arr = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { data?: unknown[] })?.data)
      ? (parsed as { data: unknown[] }).data
      : null;
  if (!arr || !arr.length) return;

  const target = market === 'spot' ? spotTickers : futTickers;
  let updated = false;

  for (let i = 0; i < arr.length; i++) {
    const item = arr[i] as Record<string, unknown>;
    const sym = typeof item.s === 'string' ? item.s.toUpperCase() : '';
    if (!sym || !sym.endsWith('USDT')) continue;
    const c = Number(item.c);
    if (!Number.isFinite(c) || c <= 0) continue;
    const o = Number(item.o);
    const h = Number(item.h);
    const l = Number(item.l);
    const v = Number(item.v);
    const q = Number(item.q);
    const evTime = Number(item.E) || Date.now();
    const chgPct24h = Number.isFinite(o) && o > 0 ? ((c - o) / o) * 100 : 0;

    target.set(sym, {
      symbol: sym,
      price: c,
      open24h: Number.isFinite(o) && o > 0 ? o : c,
      high24h: Number.isFinite(h) && h > 0 ? h : c,
      low24h: Number.isFinite(l) && l > 0 ? l : c,
      volume24h: Number.isFinite(v) ? v : 0,
      quoteVol24h: Number.isFinite(q) ? q : 0,
      chgPct24h,
      market,
      eventTime: evTime,
    });
    updated = true;
  }

  if (updated) scheduleMiniTickerNotify();
}

function openMiniTickerSocket(market: 'spot' | 'fut') {
  if (!running || listeners.size === 0) return;
  const cfg = MK[market];
  const base = cfg.ws[cfg.wsIdx % cfg.ws.length];
  const url = `${base}/ws/!miniTicker@arr`;

  let ws: WebSocket;
  try {
    ws = new WebSocket(url);
  } catch {
    scheduleMiniTickerReconnect(market);
    return;
  }

  if (market === 'spot') spotWs = ws;
  else futWs = ws;

  ws.onopen = () => {
    if (market === 'spot') spotAttempts = 0;
    else futAttempts = 0;
  };
  ws.onmessage = (ev) => {
    if (!running || typeof ev.data !== 'string') return;
    handleMiniTickerPayload(market, ev.data);
  };
  ws.onerror = () => {
    try {
      ws.close();
    } catch {
      // ignore
    }
  };
  ws.onclose = () => {
    if (market === 'spot' && spotWs === ws) spotWs = null;
    if (market === 'fut' && futWs === ws) futWs = null;
    if (!running || listeners.size === 0) return;
    cfg.wsIdx = (cfg.wsIdx + 1) % cfg.ws.length;
    scheduleMiniTickerReconnect(market);
  };
}

function scheduleMiniTickerReconnect(market: 'spot' | 'fut') {
  if (!running || listeners.size === 0) return;
  const attempts = market === 'spot' ? ++spotAttempts : ++futAttempts;
  const delay = Math.min(5000, 1200 * attempts);
  if (market === 'spot') {
    if (spotReconTimer) clearTimeout(spotReconTimer);
    spotReconTimer = setTimeout(() => openMiniTickerSocket('spot'), delay);
  } else {
    if (futReconTimer) clearTimeout(futReconTimer);
    futReconTimer = setTimeout(() => openMiniTickerSocket('fut'), delay);
  }
}

function startMiniTickerHub() {
  if (running) return;
  running = true;
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onHubVisibilityChange);
  }
  openMiniTickerSocket('spot');
  openMiniTickerSocket('fut');
}

function stopMiniTickerHub() {
  running = false;
  pendingHiddenNotify = false;
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onHubVisibilityChange);
  }
  if (batchFlushTimer) {
    clearTimeout(batchFlushTimer);
    batchFlushTimer = null;
  }
  if (spotReconTimer) {
    clearTimeout(spotReconTimer);
    spotReconTimer = null;
  }
  if (futReconTimer) {
    clearTimeout(futReconTimer);
    futReconTimer = null;
  }
  for (const ws of [spotWs, futWs]) {
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  }
  spotWs = null;
  futWs = null;
}

/**
 * Subscribe to real-time Spot + USD-M Futures !miniTicker@arr WebSockets.
 * Zero REST polling, reference-counted singleton shared across all crypto views.
 */
export function subscribeMiniTickers(listener: MiniTickerListener): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    startMiniTickerHub();
  } else if (spotTickers.size > 0 || futTickers.size > 0) {
    try {
      listener(snapshotView);
    } catch {
      // ignore
    }
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopMiniTickerHub();
    }
  };
}

export function getMiniTickerSnapshot(): MiniTickerSnapshot {
  return snapshotView;
}

export interface FastCandleStreamDelta {
  kline: Candle | null;
  tradePrice: number | null;
  tradeTime: number | null;
}

export interface FastCandleStreamCallbacks {
  onDelta: (delta: FastCandleStreamDelta) => void;
  onStatus?: (status: 'connecting' | 'live' | 'error') => void;
  onHeartbeat?: (ts: number) => void;
}

export function binanceTfToMs(tf?: string): number {
  if (!tf) return 0;
  const m = tf.trim().match(/^(\d+)([smhdwM])$/);
  if (!m) return 0;
  const val = parseInt(m[1], 10);
  switch (m[2]) {
    case 's': return val * 1_000;
    case 'm': return val * 60_000;
    case 'h': return val * 3_600_000;
    case 'd': return val * 86_400_000;
    case 'w': return val * 7 * 86_400_000;
    case 'M': return val * 30 * 86_400_000;
    default: return 0;
  }
}

/**
 * Subscribe to a combined Binance WebSocket stream for a single symbol + timeframe:
 *   @kline_${tf}   -> authoritative bar open/OHLCV/closed boundary
 *   @aggTrade      -> millisecond live trade price updates (Spot & Futures)
 *   @trade         -> millisecond raw trade fallback (Futures pairs where @aggTrade is quiet)
 *   @miniTicker    -> 1s keepalive + live close fallback during quiet trade intervals
 */
export function subscribeFastBinanceCandles(
  opts: {
    symbol: string;
    tf: string;
    market: 'spot' | 'fut';
    throttleMs?: number;
  },
  callbacks: FastCandleStreamCallbacks
): () => void {
  const cleanSym = opts.symbol.trim().toLowerCase();
  const tf = opts.tf;
  const throttleMs = opts.throttleMs ?? 25;
  let alive = true;
  let ws: WebSocket | null = null;
  let reconTimer: ReturnType<typeof setTimeout> | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempts = 0;
  let openedOnce = false;
  let currentMarket: 'spot' | 'fut' = opts.market;

  let pendingKline: Candle | null = null;
  let pendingTradePrice: number | null = null;
  let pendingTradeTime: number | null = null;
  let lastTradePrice: number | null = null;
  let lastTradeTime = 0;
  let lastTradeReceivedAt = 0;
  let currentKlineT = 0;
  let lastFlushedAt = 0;
  let lastHeartbeatAt = 0;
  let lastDataAt = 0;

  const flush = () => {
    flushTimer = null;
    if (!alive) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!pendingKline && pendingTradePrice == null) return;
    const delta: FastCandleStreamDelta = {
      kline: pendingKline,
      tradePrice: pendingTradePrice,
      tradeTime: pendingTradeTime,
    };
    pendingKline = null;
    pendingTradePrice = null;
    pendingTradeTime = null;
    lastFlushedAt = Date.now();
    callbacks.onDelta(delta);
  };

  const scheduleFlush = (immediate = false) => {
    if (!alive) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (immediate) {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      flush();
      return;
    }
    if (flushTimer !== null) return;
    const wait = Math.max(0, throttleMs - (Date.now() - lastFlushedAt));
    flushTimer = setTimeout(flush, wait);
  };

  const onFastVisibilityChange = () => {
    if (typeof document !== 'undefined' && !document.hidden && alive && (pendingKline || pendingTradePrice != null)) {
      scheduleFlush(true);
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onFastVisibilityChange);
  }

  const clearWatchdog = () => {
    if (watchdogTimer) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  };

  const connect = () => {
    if (!alive || !cleanSym) return;
    clearWatchdog();
    const cfg = MK[currentMarket];
    const wsBase = cfg.ws[cfg.wsIdx % cfg.ws.length];
    const streams =
      currentMarket === 'fut'
        ? `${cleanSym}@kline_${tf}/${cleanSym}@trade/${cleanSym}@aggTrade/${cleanSym}@miniTicker`
        : `${cleanSym}@kline_${tf}/${cleanSym}@aggTrade/${cleanSym}@miniTicker`;
    const url = `${wsBase}/stream?streams=${streams}`;

    callbacks.onStatus?.('connecting');

    try {
      ws = new WebSocket(url);
    } catch {
      callbacks.onStatus?.('error');
      reconnectAttempts++;
      reconTimer = setTimeout(connect, Math.min(5000, 1200 * reconnectAttempts));
      return;
    }

    const activeWs = ws;
    const connectStartedAt = Date.now();

    ws.onopen = () => {
      if (!alive || ws !== activeWs) return;
      openedOnce = true;
      reconnectAttempts = 0;
      const now = Date.now();
      lastHeartbeatAt = now;
      callbacks.onHeartbeat?.(now);
      callbacks.onStatus?.('live');

      // Watchdog: if the connected stream sends zero kline/trade/miniTicker events within 5s,
      // rotate mirror (or cross-fallback spot<->fut if spot has mirrors) instead of staying silently dead.
      clearWatchdog();
      watchdogTimer = setTimeout(() => {
        if (!alive || ws !== activeWs) return;
        if (lastDataAt < connectStartedAt) {
          if (currentMarket === 'fut') {
            currentMarket = 'spot';
          }
          try {
            activeWs.close();
          } catch {
            // ignore
          }
        }
      }, 5000);
    };

    ws.onmessage = (ev) => {
      if (!alive || typeof ev.data !== 'string') return;
      if (ev.data.includes('@bookTicker"')) return;

      let parsed: { stream?: string; data?: Record<string, unknown> } & Record<string, unknown>;
      try {
        parsed = JSON.parse(ev.data);
      } catch {
        return;
      }

      const payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
      const evType = typeof payload.e === 'string' ? payload.e : '';
      const now = Date.now();

      if (evType === 'kline' || (payload.k && typeof payload.k === 'object')) {
        const k = payload.k as Record<string, unknown>;
        if (!k) return;
        const bar: Candle = {
          t: Number(k.t),
          o: Number(k.o),
          h: Number(k.h),
          l: Number(k.l),
          c: Number(k.c),
          v: Number(k.v),
          closed: Boolean(k.x),
        };
        if (!Number.isFinite(bar.t) || !Number.isFinite(bar.c)) return;
        lastDataAt = now;
        clearWatchdog();
        if (now - lastHeartbeatAt >= 250) {
          lastHeartbeatAt = now;
          callbacks.onHeartbeat?.(now);
        }
        if (bar.t > currentKlineT) {
          currentKlineT = bar.t;
          if (lastTradeTime < bar.t) {
            lastTradePrice = null;
          }
        }
        const isBoundary = Boolean(pendingKline && bar.t > pendingKline.t) || bar.closed;
        // Preserve newer trade close price on the forming candle so 1-2s @kline snapshots
        // never pull the live price backward while trades are actively streaming.
        if (!bar.closed && lastTradePrice != null && lastTradeTime >= bar.t && now - lastTradeReceivedAt < 2500) {
          bar.h = Math.max(bar.h, lastTradePrice);
          bar.l = Math.min(bar.l, lastTradePrice);
          bar.c = lastTradePrice;
        } else if (bar.closed) {
          lastTradePrice = null;
        }
        pendingKline = bar;
        scheduleFlush(isBoundary);
      } else if (
        evType === 'aggTrade' ||
        evType === 'trade' ||
        (payload.p !== undefined && payload.q !== undefined)
      ) {
        const price = Number(payload.p);
        const tradeTime = Number(payload.T || payload.E || now);
        if (!Number.isFinite(price) || price <= 0) return;
        lastDataAt = now;
        clearWatchdog();
        if (now - lastHeartbeatAt >= 250) {
          lastHeartbeatAt = now;
          callbacks.onHeartbeat?.(now);
        }
        pendingTradePrice = price;
        pendingTradeTime = tradeTime;
        lastTradePrice = price;
        lastTradeTime = tradeTime;
        lastTradeReceivedAt = now;
        const qty = Number(payload.q) || 0;
        const isBuyerMaker = Boolean(payload.m);
        const candleT = pendingKline?.t || tradeTime;
        if (qty > 0) {
          candleClusterStore.recordTrade({ p: price, q: qty, t: tradeTime, m: isBuyerMaker }, candleT);
        }
        if (pendingKline && tradeTime >= pendingKline.t && !pendingKline.closed) {
          pendingKline = {
            ...pendingKline,
            c: price,
            h: Math.max(pendingKline.h, price),
            l: Math.min(pendingKline.l, price),
          };
        }
        scheduleFlush(now - lastFlushedAt >= throttleMs);
      } else if (evType === '24hrMiniTicker' || (payload.c !== undefined && payload.o !== undefined)) {
        const price = Number(payload.c);
        const evTime = Number(payload.E || now);
        if (!Number.isFinite(price) || price <= 0) return;
        lastDataAt = now;
        clearWatchdog();
        if (now - lastHeartbeatAt >= 250) {
          lastHeartbeatAt = now;
          callbacks.onHeartbeat?.(now);
        }
        // Only apply miniTicker close when no fresher aggTrade/trade arrived in the last 400ms
        if (now - lastTradeReceivedAt >= 400) {
          pendingTradePrice = price;
          pendingTradeTime = evTime;
          lastTradePrice = price;
          lastTradeTime = evTime;
          if (pendingKline && evTime >= pendingKline.t && !pendingKline.closed) {
            pendingKline = {
              ...pendingKline,
              c: price,
              h: Math.max(pendingKline.h, price),
              l: Math.min(pendingKline.l, price),
            };
          }
          scheduleFlush(now - lastFlushedAt >= throttleMs);
        }
      }
    };

    ws.onerror = () => {
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      clearWatchdog();
      if (!alive) return;
      callbacks.onStatus?.('connecting');
      cfg.wsIdx = (cfg.wsIdx + 1) % cfg.ws.length;
      reconnectAttempts++;
      const delay = !openedOnce && reconnectAttempts === 1 ? 150 : Math.min(5000, 1200 * reconnectAttempts);
      reconTimer = setTimeout(connect, delay);
    };
  };

  connect();

  return () => {
    alive = false;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onFastVisibilityChange);
    }
    clearWatchdog();
    if (flushTimer) clearTimeout(flushTimer);
    if (reconTimer) clearTimeout(reconTimer);
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  };
}

/**
 * Pure helper to merge a FastCandleStreamDelta onto the current Candle[] state array.
 */
export function applyFastCandleDelta(
  prev: Candle[],
  delta: FastCandleStreamDelta,
  maxBars = 500,
  tfMs?: number
): Candle[] {
  let next = prev;

  if (delta.kline) {
    const bar = delta.kline;
    if (!next.length) {
      next = [bar];
    } else {
      const last = next[next.length - 1];
      if (bar.t === last.t) {
        const keepNewerTrade = delta.tradePrice == null && !bar.closed && bar.v < last.v;
        const merged: Candle = {
          ...bar,
          h: Math.max(bar.h, last.h),
          l: Math.min(bar.l, last.l),
          c: keepNewerTrade ? last.c : bar.c,
          v: Math.max(bar.v, last.v),
        };
        if (
          merged.o !== last.o ||
          merged.h !== last.h ||
          merged.l !== last.l ||
          merged.c !== last.c ||
          merged.v !== last.v ||
          merged.closed !== last.closed
        ) {
          next = [...next.slice(0, -1), merged];
        }
      } else if (bar.t > last.t) {
        const finalized = last.closed ? last : { ...last, closed: true };
        next = [...next.slice(-(maxBars - 1), -1), finalized, bar];
      }
    }
  }

  if (delta.tradePrice != null && next.length > 0) {
    const last = next[next.length - 1];
    const p = delta.tradePrice;
    const canRollover = Boolean(!delta.kline && tfMs && tfMs > 0 && tfMs <= 86_400_000 && last.t > 0);
    const tradeTs = delta.tradeTime && Number.isFinite(delta.tradeTime) ? delta.tradeTime : Date.now();
    const bucketT = canRollover && tfMs ? Math.floor(tradeTs / tfMs) * tfMs : last.t;

    if (canRollover && bucketT > last.t) {
      const closedPrev = last.closed ? last : { ...last, closed: true };
      const freshBar: Candle = {
        t: bucketT,
        o: p,
        h: p,
        l: p,
        c: p,
        v: 0,
        closed: false,
      };
      next = [...next.slice(-(maxBars - 1), -1), closedPrev, freshBar];
    } else {
      const updated: Candle = {
        ...last,
        c: p,
        h: Math.max(last.h, p),
        l: Math.min(last.l, p),
      };
      if (updated.c !== last.c || updated.h !== last.h || updated.l !== last.l) {
        next = [...next.slice(0, -1), updated];
      }
    }
  }

  return next;
}
