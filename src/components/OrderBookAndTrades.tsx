import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  Columns2,
  Copy,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Zap,
} from 'lucide-react';
import { OrderBookGrouped, OrderBookRaw, RecentTradeRow, SymbolSource } from '../types';
import { MK, binanceRest } from '../services/marketApi';
import { formatObStatus, groupOrderBook } from '../services/orderBookUtils';
import {
  fp,
  istStamp,
  niceStep,
  qtyFmt,
  readStorageJson,
  readStorageString,
  tickFmt,
  usdCompact,
  writeStorageJson,
  writeStorageString,
} from '../utils/format';
import { cachedFetchJson } from '../utils/networkCache';

const OB_STEPS = [0.01, 0.1, 1, 5, 10, 25, 50, 100, 250, 500, 1000];
const OB_STEPS_KEY = 'trackerdesk-ob-steps-v1';
const TW_PREFS_KEY = 'trackerdesk-trades-whales-prefs-v1';

function readSavedObStep(symbol: string): number | null {
  const map = readStorageJson<Record<string, unknown> | null>(OB_STEPS_KEY, null);
  const v = map && typeof map === 'object' ? Number(map[symbol]) : NaN;
  return Number.isFinite(v) && v > 0 ? v : null;
}

function writeSavedObStep(symbol: string, step: number) {
  const prev = readStorageJson<Record<string, unknown>>(OB_STEPS_KEY, {});
  const next = prev && typeof prev === 'object' ? { ...prev, [symbol]: step } : { [symbol]: step };
  writeStorageJson(OB_STEPS_KEY, next);
}

/* ==================== BINANCE DIFF-DEPTH ORDER BOOK + DEPTH CHART ==================== */
interface OrderBookPanelProps {
  sym: string;
  src: SymbolSource;
  market: 'spot' | 'fut';
  lastPrice: number | null;
  active: boolean;
  onGroupedChange: (grouped: OrderBookGrouped | null) => void;
  onSelectPrice?: (price: number) => void;
  className?: string;
}

export const OrderBookPanel: React.FC<OrderBookPanelProps> = ({
  sym,
  src,
  market,
  lastPrice,
  active,
  onGroupedChange,
  onSelectPrice,
  className = '',
}) => {
  const [obStep, setObStep] = useState<number>(
    () => readSavedObStep(sym) ?? (sym === 'BTCUSDT' ? 25 : 1)
  );
  const [obMin, setObMin] = useState<number>(() => {
    const sv = readStorageJson<Record<string, unknown> | null>('trackerdesk-prefs-v1', null);
    const v = Number(sv?.obMin);
    return sv && Number.isFinite(v) && v >= 0 ? v : 0.1;
  });
  const [layoutMode, setLayoutMode] = useState<'split' | 'ladder'>(() => {
    const s = readStorageString('trackerdesk-ob-layout-v1', 'split');
    return s === 'ladder' ? 'ladder' : 'split';
  });
  const [showDepthCanvas, setShowDepthCanvas] = useState(true);
  const [copiedPrice, setCopiedPrice] = useState<number | null>(null);
  const [status, setStatus] = useState('Order book initializing…');
  const [book, setBook] = useState<OrderBookRaw | null>(null);
  const [obAt, setObAt] = useState<number>(0);

  const depthCanvasRef = useRef<HTMLCanvasElement>(null);
  const prevSymRef = useRef<string>(sym);
  const stepInitializedSymRef = useRef<string | null>(
    readSavedObStep(sym) !== null || sym === 'BTCUSDT' ? sym : null
  );

  // Restore saved step on symbol change, or auto-derive default once when symbol has no saved user choice.
  // Never overwrite a user-chosen step on live lastPrice ticks.
  useEffect(() => {
    if (prevSymRef.current !== sym) {
      prevSymRef.current = sym;
      const saved = readSavedObStep(sym);
      if (saved != null) {
        setObStep(saved);
        stepInitializedSymRef.current = sym;
        return;
      }
      stepInitializedSymRef.current = null;
    }

    if (stepInitializedSymRef.current === sym) return;

    const saved = readSavedObStep(sym);
    if (saved != null) {
      setObStep(saved);
      stepInitializedSymRef.current = sym;
      return;
    }

    if (sym === 'BTCUSDT') {
      setObStep(25);
      stepInitializedSymRef.current = sym;
    } else if (lastPrice && lastPrice > 0) {
      setObStep(niceStep(Math.max(1e-9, lastPrice * 0.0005)));
      stepInitializedSymRef.current = sym;
    }
  }, [sym, lastPrice]);

  const onGroupedChangeRef = useRef(onGroupedChange);
  onGroupedChangeRef.current = onGroupedChange;
  const activeStreamKeyRef = useRef('');

  // Real Binance diff-depth WS + 5000/1000-level REST snapshot sync
  useEffect(() => {
    if (src !== 'bn' || !sym || !active) {
      activeStreamKeyRef.current = '';
      setBook(null);
      onGroupedChangeRef.current(null);
      setStatus(
        src !== 'bn'
          ? 'Order book is only available for Binance crypto pairs.'
          : 'Paused while inactive.'
      );
      return;
    }

    const symMarketKey = `${sym}|${src}`;
    if (activeStreamKeyRef.current !== symMarketKey) {
      activeStreamKeyRef.current = symMarketKey;
      setBook(null);
      onGroupedChangeRef.current(null);
    }

    let token = 1;
    let wsHost = 0;
    let retry = 0;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let renderTimer: ReturnType<typeof setTimeout> | null = null;
    let refreshInterval: ReturnType<typeof setInterval> | null = null;
    let bids: Map<number, number> | null = null;
    let asks: Map<number, number> | null = null;
    let lastId = 0;
    let eventTime = Date.now();
    let gapTimer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    type DiffEvent = {
      U: number;
      u: number;
      pu: number | null;
      b: [string, string][];
      a: [string, string][];
      E: number;
    };
    let buffer: DiffEvent[] = [];
    let pending: { lastUpdateId: number; bids: [string, string][]; asks: [string, string][] } | null =
      null;
    let synced = false;
    let resyncing = false;

    const applyChanges = (map: Map<number, number>, changes: [string, string][]) => {
      for (const row of changes || []) {
        const p = Number(row[0]);
        const q = Number(row[1]);
        if (!(p > 0) || !Number.isFinite(q) || q < 0) continue;
        if (q === 0) map.delete(p);
        else map.set(p, q);
      }
    };

    const commitBook = () => {
      if (!bids || !asks) return;
      const bArr = [...bids.entries()].sort((a, b) => b[0] - a[0]).slice(0, 5000);
      const aArr = [...asks.entries()].sort((a, b) => a[0] - b[0]).slice(0, 5000);
      setBook({ bids: bArr, asks: aArr, lastUpdateId: lastId });
      setObAt(eventTime || Date.now());
      setStatus(formatObStatus(bArr.length, aArr.length, eventTime || Date.now()));
    };

    const scheduleRender = () => {
      if (renderTimer) return;
      renderTimer = setTimeout(() => {
        renderTimer = null;
        if (synced && token > 0) commitBook();
      }, 250);
    };

    const triggerGap = (reason: string) => {
      if (!synced && !pending) return;
      synced = false;
      resyncing = false;
      pending = null;
      buffer = [];
      // Keep last valid book rendered so chart & tables never blank out during background recovery
      setStatus(`Resynchronizing order book · ${reason}`);
      if (gapTimer) clearTimeout(gapTimer);
      gapTimer = setTimeout(() => {
        gapTimer = null;
        if (token > 0) resnapshot('sequence recovery');
      }, 150);
    };

    const trySync = () => {
      if (!pending || !resyncing) return;
      const snap = pending;
      const isFut = activeMarket === 'fut';
      buffer = buffer.filter((x) => (isFut ? x.u >= snap.lastUpdateId : x.u > snap.lastUpdateId));
      if (!buffer.length) return;
      const first = buffer[0];
      const aligned = isFut
        ? first.U <= snap.lastUpdateId && first.u >= snap.lastUpdateId
        : first.U <= snap.lastUpdateId + 1 && first.u >= snap.lastUpdateId + 1;
      if (!aligned) {
        if ((isFut && first.U > snap.lastUpdateId) || (!isFut && first.U > snap.lastUpdateId + 1)) {
          triggerGap('snapshot sequence gap');
        }
        return;
      }
      const bMap = new Map<number, number>();
      for (const x of snap.bids) {
        const p = Number(x[0]),
          q = Number(x[1]);
        if (p > 0 && q > 0) bMap.set(p, q);
      }
      const aMap = new Map<number, number>();
      for (const x of snap.asks) {
        const p = Number(x[0]),
          q = Number(x[1]);
        if (p > 0 && q > 0) aMap.set(p, q);
      }
      let last = snap.lastUpdateId;
      let evT = Date.now();
      let matchedFirst = false;
      for (const ev of buffer) {
        if (isFut ? ev.u < last : ev.u <= last) continue;
        if (matchedFirst) {
          const ok = isFut && ev.pu != null ? ev.pu === last : ev.U <= last + 1;
          if (!ok) {
            triggerGap(`sequence gap at update ${ev.U}`);
            return;
          }
        }
        matchedFirst = true;
        applyChanges(bMap, ev.b);
        applyChanges(aMap, ev.a);
        last = ev.u;
        evT = ev.E;
      }
      bids = bMap;
      asks = aMap;
      lastId = last;
      eventTime = evT;
      buffer = [];
      pending = null;
      resyncing = false;
      synced = true;
      retry = 0;
      commitBook();
    };

    let activeMarket: 'spot' | 'fut' = market;

    const resnapshot = async (why = 'snapshot refresh') => {
      if (token === 0 || resyncing) return;
      resyncing = true;
      pending = null;
      buffer = [];
      setStatus(
        `${why} · fetching ${activeMarket === 'fut' ? '1,000' : '5,000'}-level REST snapshot…`
      );
      try {
        let d: { lastUpdateId: number; bids: [string, string][]; asks: [string, string][] };
        try {
          d = await binanceRest<{
            lastUpdateId: number;
            bids: [string, string][];
            asks: [string, string][];
          }>(activeMarket, `/depth?symbol=${sym}&limit=${activeMarket === 'fut' ? 1000 : 5000}`);
        } catch {
          const altMarket: 'spot' | 'fut' = activeMarket === 'spot' ? 'fut' : 'spot';
          d = await binanceRest<{
            lastUpdateId: number;
            bids: [string, string][];
            asks: [string, string][];
          }>(altMarket, `/depth?symbol=${sym}&limit=${altMarket === 'fut' ? 1000 : 5000}`);
          if (token === 0) return;
          activeMarket = altMarket;
          resyncing = false;
          pending = null;
          buffer = [];
          if (ws) {
            ws.onopen = null;
            ws.onmessage = null;
            ws.onclose = null;
            ws.onerror = null;
            try {
              ws.close();
            } catch {
              // ignore
            }
            ws = null;
          }
          openSocket();
          return;
        }
        if (token === 0) return;
        pending = {
          lastUpdateId: Number(d.lastUpdateId),
          bids: d.bids || [],
          asks: d.asks || [],
        };
        trySync();
        if (resyncing) {
          setStatus(`REST snapshot received · waiting for matching live depth sequence · ${why}`);
        }
      } catch (e) {
        if (token === 0) return;
        resyncing = false;
        pending = null;
        setStatus(
          `Order book snapshot failed · retrying: ${e instanceof Error ? e.message : 'network error'}`
        );
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          retryTimer = null;
          if (token > 0) resnapshot('snapshot retry');
        }, 3000);
      }
    };

    const openSocket = () => {
      if (token === 0) return;
      const hosts = MK[activeMarket].ws;
      const url = `${hosts[wsHost % hosts.length]}/ws/${sym.toLowerCase()}@depth@100ms`;
      try {
        ws = new WebSocket(url);
      } catch {
        const wait = Math.min(1000 * Math.pow(2, retry++), 15000);
        reconnectTimer = setTimeout(() => {
          wsHost++;
          openSocket();
        }, wait);
        return;
      }
      ws.onopen = () => {
        if (token === 0) return;
        retry = 0;
        resnapshot('live stream connected');
      };
      ws.onmessage = (e) => {
        if (token === 0) return;
        let msg;
        try {
          msg = JSON.parse(e.data);
        } catch {
          return;
        }
        const ev = msg.data || msg;
        if (!ev || !Number.isFinite(Number(ev.U)) || !Number.isFinite(Number(ev.u))) return;
        const item: DiffEvent = {
          U: Number(ev.U),
          u: Number(ev.u),
          pu: ev.pu != null && Number.isFinite(Number(ev.pu)) ? Number(ev.pu) : null,
          b: ev.b || [],
          a: ev.a || [],
          E: Number(ev.E) || Date.now(),
        };
        if (resyncing || !synced) {
          buffer.push(item);
          if (buffer.length > 12000) {
            buffer = [];
            pending = null;
            resyncing = false;
            triggerGap('diff buffer overflow');
          } else {
            trySync();
          }
          return;
        }
        if (item.u <= lastId) return;
        const continuous =
          activeMarket === 'fut' && item.pu != null ? item.pu === lastId : item.U <= lastId + 1;
        if (!continuous) {
          triggerGap(`missed update IDs ${lastId + 1}–${item.U - 1}`);
          return;
        }
        if (bids && asks) {
          applyChanges(bids, item.b);
          applyChanges(asks, item.a);
        }
        lastId = item.u;
        eventTime = item.E;
        scheduleRender();
      };
      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        if (token === 0) return;
        synced = false;
        resyncing = false;
        pending = null;
        buffer = [];
        setStatus('Depth stream disconnected · reconnecting…');
        const wait = Math.min(1000 * Math.pow(2, retry++), 15000);
        reconnectTimer = setTimeout(() => {
          wsHost++;
          openSocket();
        }, wait);
      };
    };

    setStatus(`Connecting to Binance ${market === 'fut' ? 'USD-M futures' : 'spot'} depth stream…`);
    openSocket();
    refreshInterval = setInterval(() => {
      if (token > 0 && !document.hidden) resnapshot('5-minute refresh');
    }, 300000);

    return () => {
      token = 0;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (renderTimer) clearTimeout(renderTimer);
      if (gapTimer) clearTimeout(gapTimer);
      if (retryTimer) clearTimeout(retryTimer);
      if (refreshInterval) clearInterval(refreshInterval);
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
  }, [sym, src, market, active]);

  const grouped = useMemo(() => groupOrderBook(book, obStep), [book, obStep]);

  useEffect(() => {
    onGroupedChange(grouped);
  }, [grouped, onGroupedChange]);

  const bookRef = useRef<OrderBookRaw | null>(null);
  bookRef.current = book;

  // Draw ±2% Cumulative Depth Chart without overriding CSS width (prevents ResizeObserver / grid width jitter)
  const drawDepth = useCallback(() => {
    const cv = depthCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const parent = cv.parentElement;
    const W = Math.floor(parent.clientWidth);
    const H = Math.floor(parent.clientHeight);
    if (W <= 0 || H <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(W * dpr);
    const targetH = Math.round(H * dpr);
    if (cv.width !== targetW) cv.width = targetW;
    if (cv.height !== targetH) cv.height = targetH;

    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    const currentBook = bookRef.current;
    if (!currentBook || !currentBook.bids.length || !currentBook.asks.length) return;

    const bids = currentBook.bids;
    const asks = currentBook.asks;
    const mid = (bids[0][0] + asks[0][0]) / 2;
    const cs = getComputedStyle(document.documentElement);
    const C = {
      up: cs.getPropertyValue('--up').trim() || '#10b981',
      down: cs.getPropertyValue('--down').trim() || '#f43f5e',
      mute: cs.getPropertyValue('--mute').trim() || '#64748b',
      acc: cs.getPropertyValue('--accent').trim() || '#3b82f6',
    };

    const R = 0.02;
    const pad = { l: 8, r: 8, t: 18, b: 22 };
    const pw = Math.max(40, W - pad.l - pad.r);
    const ph = Math.max(40, H - pad.t - pad.b);
    const lo = mid * (1 - R);
    const hi = mid * (1 + R);
    const base = pad.t + ph;

    const cb: [number, number][] = [];
    let s = 0;
    for (const [p, q] of bids) {
      if (p < lo) break;
      s += q;
      cb.push([p, s]);
    }
    const ca: [number, number][] = [];
    s = 0;
    for (const [p, q] of asks) {
      if (p > hi) break;
      s += q;
      ca.push([p, s]);
    }

    const maxC = Math.max(1e-9, cb.length ? cb[cb.length - 1][1] : 0, ca.length ? ca[ca.length - 1][1] : 0);
    const xOf = (p: number) => pad.l + ((p - lo) / (hi - lo)) * pw;
    const yOf = (c: number) => base - (c / maxC) * ph;

    const area = (pts: [number, number][], fill: string, stroke: string) => {
      if (!pts.length) return;
      g.beginPath();
      g.moveTo(xOf(mid), base);
      pts.forEach(([p, c]) => g.lineTo(xOf(p), yOf(c)));
      g.lineTo(xOf(pts[pts.length - 1][0]), base);
      g.closePath();
      g.fillStyle = fill;
      g.fill();
      g.strokeStyle = stroke;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(xOf(mid), base);
      pts.forEach(([p, c]) => g.lineTo(xOf(p), yOf(c)));
      g.stroke();
    };

    area(cb, 'rgba(40,180,120,0.28)', C.up);
    area(ca, 'rgba(230,80,90,0.28)', C.down);

    g.strokeStyle = C.acc;
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(xOf(mid), pad.t);
    g.lineTo(xOf(mid), base);
    g.stroke();
    g.setLineDash([]);

    const findWall = (side: [number, number][]) => {
      let best: [number, number] | null = null;
      for (const [p, q] of side) {
        if (p < lo || p > hi) continue;
        if (!best || q > best[1]) best = [p, q];
      }
      return best;
    };
    const wb = findWall(bids);
    const wa = findWall(asks);
    g.font = '10px "JetBrains Mono", monospace';
    const markWall = (w: [number, number] | null, col: string, label: string, left: boolean) => {
      if (!w) return;
      const x = xOf(w[0]);
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(x, base);
      g.lineTo(x - 4, base + 7);
      g.lineTo(x + 4, base + 7);
      g.fill();
      g.textAlign = left ? 'right' : 'left';
      g.textBaseline = 'top';
      g.fillText(label, left ? x - 6 : x + 6, base + 8);
    };
    markWall(wb, C.up, 'bid wall ' + fp(wb?.[0] ?? 0), true);
    markWall(wa, C.down, 'ask wall ' + fp(wa?.[0] ?? 0), false);

    let bq = 0;
    let aq = 0;
    for (const [p, q] of bids) {
      if (p < mid * 0.99) break;
      bq += q;
    }
    for (const [p, q] of asks) {
      if (p > mid * 1.01) break;
      aq += q;
    }
    const imb = bq + aq > 0 ? ((bq - aq) / (bq + aq)) * 100 : 0;
    g.textBaseline = 'top';
    g.textAlign = 'center';
    g.fillStyle = imb > 0 ? C.up : imb < 0 ? C.down : C.mute;
    g.fillText(
      `imbalance ±1%: ${imb >= 0 ? '+' : ''}${imb.toFixed(1)}% · ${
        imb > 10 ? 'bid-heavy' : imb < -10 ? 'ask-heavy' : 'balanced'
      }`,
      W / 2,
      0
    );
  }, []);

  useEffect(() => {
    drawDepth();
  }, [book, drawDepth]);

  useEffect(() => {
    const cv = depthCanvasRef.current;
    const parent = cv?.parentElement;
    if (!parent) return;
    drawDepth();
    const ro = new ResizeObserver(() => {
      drawDepth();
    });
    ro.observe(parent);
    return () => ro.disconnect();
  }, [drawDepth]);

  const stepOptions = useMemo(() => [...new Set([...OB_STEPS, obStep])].sort((a, b) => a - b), [obStep]);

  // Contextual quick-step presets tailored to current symbol price magnitude
  const quickSteps = useMemo(() => {
    const px = lastPrice && lastPrice > 0 ? lastPrice : grouped?.bids[0]?.p || 0;
    if (px >= 10000) return [5, 10, 25, 50, 100, 250];
    if (px >= 500) return [0.5, 1, 5, 10, 25, 50];
    if (px >= 20) return [0.05, 0.1, 0.5, 1, 5];
    return [0.001, 0.01, 0.1, 1];
  }, [lastPrice, grouped]);

  const handleSetStep = (next: number) => {
    if (!Number.isFinite(next) || next <= 0) return;
    setObStep(next);
    stepInitializedSymRef.current = sym;
    writeSavedObStep(sym, next);
  };

  const fpx = (v: number) => {
    const d = v > 0 ? Math.floor(Math.log10(v)) + 1 : 1;
    return v.toLocaleString('en', { maximumFractionDigits: Math.min(12, Math.max(0, 5 - d)) });
  };
  const fq = (q: number) => q.toLocaleString('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  const bids = grouped?.bids.slice(0, 600) || [];
  const asks = grouped?.asks.slice(0, 600) || [];
  const maxCum = Math.max(
    1e-9,
    bids.reduce((a, x) => a + x.q, 0),
    asks.reduce((a, x) => a + x.q, 0)
  );
  const bestBid = grouped?.bids[0]?.p ?? null;
  const bestAsk = grouped?.asks[0]?.p ?? null;
  const midPrice = bestBid && bestAsk ? (bestBid + bestAsk) / 2 : null;
  const spread = bestBid && bestAsk ? bestAsk - bestBid : 0;
  const spreadBps = midPrice && midPrice > 0 ? (spread / midPrice) * 10000 : 0;

  const handlePriceClick = (price: number) => {
    try {
      navigator.clipboard?.writeText(String(price));
      setCopiedPrice(price);
      setTimeout(() => setCopiedPrice((prev) => (prev === price ? null : prev)), 1500);
    } catch {
      // ignore
    }
    if (onSelectPrice) onSelectPrice(price);
  };

  const handleToggleLayout = (mode: 'split' | 'ladder') => {
    setLayoutMode(mode);
    writeStorageString('trackerdesk-ob-layout-v1', mode);
  };

  // Wall distance metrics relative to mid price
  const bidWallDistPct =
    grouped?.maxBid && midPrice && midPrice > 0
      ? (((grouped.maxBid.p - midPrice) / midPrice) * 100).toFixed(2)
      : null;
  const askWallDistPct =
    grouped?.maxAsk && midPrice && midPrice > 0
      ? (((grouped.maxAsk.p - midPrice) / midPrice) * 100).toFixed(2)
      : null;

  return (
    <section className={`td-card p-4 space-y-3 ${className}`}>
      {/* Header + Grouping Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Order Book &amp; ±2% Depth ({sym})
            </h3>
            {copiedPrice != null && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-600/15 text-blue-600 dark:text-blue-400 border border-blue-500/30">
                <Check className="w-3 h-3" /> Copied {fp(copiedPrice)}
              </span>
            )}
          </div>
          <p className="text-[11px] font-mono text-slate-400">
            {status}
            {obAt ? ` · ${istStamp(obAt)}` : ''} · Click any price to copy/trade
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Layout Mode Toggle (Split vs Vertical Ladder) */}
          <div
            className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px] font-mono"
            role="group"
            aria-label="Order book layout mode"
          >
            <button
              type="button"
              onClick={() => handleToggleLayout('split')}
              title="Side-by-side Bids and Asks"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer transition-colors ${
                layoutMode === 'split'
                  ? 'bg-blue-600 text-white font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Columns2 className="w-3 h-3" />
              <span>Split</span>
            </button>
            <button
              type="button"
              onClick={() => handleToggleLayout('ladder')}
              title="Vertical continuous depth ladder"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer transition-colors ${
                layoutMode === 'ladder'
                  ? 'bg-blue-600 text-white font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <ArrowUpDown className="w-3 h-3" />
              <span>Ladder</span>
            </button>
          </div>

          {/* Toggle Depth Canvas */}
          <button
            type="button"
            onClick={() => setShowDepthCanvas((v) => !v)}
            title={showDepthCanvas ? 'Hide depth curve chart' : 'Show depth curve chart'}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-mono transition-colors cursor-pointer ${
              showDepthCanvas
                ? 'border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Layers className="w-3 h-3" />
            <span className="hidden sm:inline">Depth Chart</span>
          </button>

          {/* Quick Step Buttons */}
          <div
            className="hidden sm:inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px] font-mono"
            role="group"
            aria-label="Quick order book step size"
          >
            {quickSteps.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => handleSetStep(s)}
                className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                  Math.abs(obStep - s) < 1e-9
                    ? 'bg-blue-600 text-white font-bold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1 text-slate-500">
            <span>Step</span>
            <select
              value={obStep}
              onChange={(e) => handleSetStep(Number(e.target.value))}
              className="px-2 py-1 font-mono font-semibold rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100"
            >
              {stepOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1 text-slate-500">
            <span>Min qty</span>
            <input
              type="number"
              min={0}
              step={0.1}
              value={obMin}
              onChange={(e) => {
                const v = Math.max(0, Number(e.target.value) || 0);
                setObMin(v);
                try {
                  const prev = JSON.parse(localStorage.getItem('trackerdesk-prefs-v1') || '{}');
                  localStorage.setItem('trackerdesk-prefs-v1', JSON.stringify({ ...prev, obMin: v }));
                } catch {
                  // ignore
                }
              }}
              className="w-20 px-2 py-1 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100"
            />
          </label>
        </div>
      </div>

      {/* Top-of-Book KPI Strip */}
      {grouped && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs font-mono tabular-nums">
          <div
            onClick={() => bestBid != null && handlePriceClick(bestBid)}
            className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50 p-1 rounded transition-colors"
            title="Click to copy best bid"
          >
            <div className="font-sans text-[10px] uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <span>Best Bid</span>
              <Copy className="w-2.5 h-2.5 opacity-40" />
            </div>
            <div className="font-bold text-emerald-600 dark:text-emerald-400">
              {bestBid != null ? fpx(bestBid) : '—'}
            </div>
          </div>
          <div>
            <div className="font-sans text-[10px] uppercase tracking-wider text-slate-400">
              Spread
            </div>
            <div className="font-bold text-slate-800 dark:text-slate-100">
              {fp(spread)}{' '}
              <span className="text-[10px] font-normal text-slate-400">
                ({spreadBps.toFixed(2)} bps)
              </span>
            </div>
          </div>
          <div
            onClick={() => bestAsk != null && handlePriceClick(bestAsk)}
            className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50 p-1 rounded transition-colors"
            title="Click to copy best ask"
          >
            <div className="font-sans text-[10px] uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <span>Best Ask</span>
              <Copy className="w-2.5 h-2.5 opacity-40" />
            </div>
            <div className="font-bold text-rose-600 dark:text-rose-400">
              {bestAsk != null ? fpx(bestAsk) : '—'}
            </div>
          </div>
          <div
            onClick={() => grouped.maxBid && handlePriceClick(grouped.maxBid.p)}
            className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50 p-1 rounded transition-colors"
            title="Click to copy peak bid wall price"
          >
            <div className="font-sans text-[10px] uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <span>Peak Bid Wall</span>
              {bidWallDistPct != null && (
                <span className="text-emerald-600 dark:text-emerald-400 font-mono text-[9px]">
                  {bidWallDistPct}%
                </span>
              )}
            </div>
            <div className="font-semibold text-emerald-600 dark:text-emerald-400 truncate">
              {grouped.maxBid ? `${fpx(grouped.maxBid.p)} (${fq(grouped.maxBid.q)})` : '—'}
            </div>
          </div>
          <div
            onClick={() => grouped.maxAsk && handlePriceClick(grouped.maxAsk.p)}
            className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/50 p-1 rounded transition-colors"
            title="Click to copy peak ask wall price"
          >
            <div className="font-sans text-[10px] uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <span>Peak Ask Wall</span>
              {askWallDistPct != null && (
                <span className="text-rose-600 dark:text-rose-400 font-mono text-[9px]">
                  +{askWallDistPct}%
                </span>
              )}
            </div>
            <div className="font-semibold text-rose-600 dark:text-rose-400 truncate">
              {grouped.maxAsk ? `${fpx(grouped.maxAsk.p)} (${fq(grouped.maxAsk.q)})` : '—'}
            </div>
          </div>
        </div>
      )}

      {/* Main Order Book Container */}
      <div
        className={`grid grid-cols-1 ${
          showDepthCanvas ? 'xl:grid-cols-12' : 'xl:grid-cols-1'
        } gap-3.5 items-stretch`}
      >
        {/* Cumulative Depth Curve (Left) */}
        {showDepthCanvas && (
          <div className="xl:col-span-5 min-w-0 overflow-hidden rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30 p-2 flex flex-col justify-between">
            <div className="relative w-full h-[260px] xl:h-[330px] overflow-hidden">
              <canvas ref={depthCanvasRef} className="block w-full h-full" />
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 pt-1 px-1">
              <span>Near step: {obStep}</span>
              <span>Far step: {obStep * 10}</span>
            </div>
          </div>
        )}

        {grouped ? (
          <div className={`${showDepthCanvas ? 'xl:col-span-7' : 'w-full'} min-w-0`}>
            {layoutMode === 'split' ? (
              /* Split Layout: Bids on left, Asks on right */
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Bids */}
                <div className="min-w-0 h-[300px] xl:h-[330px] overflow-y-auto border border-slate-200/70 dark:border-slate-800 rounded-lg">
                  <table className="w-full table-fixed text-xs font-mono tabular-nums">
                    <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-1.5 px-2 text-right">Total ($)</th>
                        <th className="py-1.5 px-2 text-right">Bid qty</th>
                        <th className="py-1.5 px-2 text-right text-emerald-600 dark:text-emerald-400">
                          Bid price
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100/70 dark:divide-slate-800/40">
                      {(() => {
                        let cum = 0;
                        return bids
                          .map((x, i) => {
                            cum += x.q;
                            return { x, cum, i };
                          })
                          .filter((o) => o.i < 10 || o.x.q >= obMin)
                          .map(({ x, cum: cVal }) => {
                            const w = ((cVal / maxCum) * 100).toFixed(1);
                            const isMax = x === grouped.maxBid;
                            const isCopied = copiedPrice === x.p;
                            return (
                              <tr
                                key={x.p}
                                onClick={() => handlePriceClick(x.p)}
                                title="Click to copy bid price"
                                className="cursor-pointer transition-colors hover:brightness-105"
                                style={{
                                  background: `linear-gradient(to left, rgba(16,185,129,${
                                    isMax ? 0.36 : 0.16
                                  }) ${w}%, transparent ${w}%)`,
                                }}
                              >
                                <td className="py-1 px-2 text-right text-slate-400 text-[11px]">
                                  {usdCompact(x.p * x.q)}
                                </td>
                                <td
                                  className={`py-1 px-2 text-right ${
                                    isMax ? 'font-bold text-slate-900 dark:text-white' : ''
                                  }`}
                                >
                                  {isMax && (
                                    <span className="mr-1 text-[9px] uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                                      Wall
                                    </span>
                                  )}
                                  {fq(x.q)}
                                </td>
                                <td
                                  className={`py-1 px-2 text-right font-semibold text-emerald-600 dark:text-emerald-400 ${
                                    isCopied ? 'bg-blue-600/20 text-blue-500' : ''
                                  }`}
                                >
                                  {fpx(x.p)}
                                </td>
                              </tr>
                            );
                          });
                      })()}
                    </tbody>
                  </table>
                </div>

                {/* Asks */}
                <div className="min-w-0 h-[300px] xl:h-[330px] overflow-y-auto border border-slate-200/70 dark:border-slate-800 rounded-lg">
                  <table className="w-full table-fixed text-xs font-mono tabular-nums">
                    <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-1.5 px-2 text-left text-rose-600 dark:text-rose-400">
                          Ask price
                        </th>
                        <th className="py-1.5 px-2 text-right">Ask qty</th>
                        <th className="py-1.5 px-2 text-right">Total ($)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100/70 dark:divide-slate-800/40">
                      {(() => {
                        let cum = 0;
                        return asks
                          .map((x, i) => {
                            cum += x.q;
                            return { x, cum, i };
                          })
                          .filter((o) => o.i < 10 || o.x.q >= obMin)
                          .map(({ x, cum: cVal }) => {
                            const w = ((cVal / maxCum) * 100).toFixed(1);
                            const isMax = x === grouped.maxAsk;
                            const isCopied = copiedPrice === x.p;
                            return (
                              <tr
                                key={x.p}
                                onClick={() => handlePriceClick(x.p)}
                                title="Click to copy ask price"
                                className="cursor-pointer transition-colors hover:brightness-105"
                                style={{
                                  background: `linear-gradient(to right, rgba(244,63,94,${
                                    isMax ? 0.36 : 0.16
                                  }) ${w}%, transparent ${w}%)`,
                                }}
                              >
                                <td
                                  className={`py-1 px-2 text-left font-semibold text-rose-600 dark:text-rose-400 ${
                                    isCopied ? 'bg-blue-600/20 text-blue-500' : ''
                                  }`}
                                >
                                  {fpx(x.p)}
                                </td>
                                <td
                                  className={`py-1 px-2 text-right ${
                                    isMax ? 'font-bold text-slate-900 dark:text-white' : ''
                                  }`}
                                >
                                  {isMax && (
                                    <span className="mr-1 text-[9px] uppercase tracking-wider text-rose-600 dark:text-rose-400">
                                      Wall
                                    </span>
                                  )}
                                  {fq(x.q)}
                                </td>
                                <td className="py-1 px-2 text-right text-slate-400 text-[11px]">
                                  {usdCompact(x.p * x.q)}
                                </td>
                              </tr>
                            );
                          });
                      })()}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              /* Ladder Layout: Unified Vertical Continuous Order Book */
              <div className="min-w-0 h-[300px] xl:h-[330px] overflow-y-auto border border-slate-200/70 dark:border-slate-800 rounded-lg">
                <table className="w-full table-fixed text-xs font-mono tabular-nums">
                  <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-1.5 px-2.5 text-left">Side &amp; Price</th>
                      <th className="py-1.5 px-2.5 text-right">Size</th>
                      <th className="py-1.5 px-2.5 text-right">Notional</th>
                      <th className="py-1.5 px-2.5 text-right">Depth</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100/70 dark:divide-slate-800/40">
                    {/* Asks displayed descending to spread touch */}
                    {(() => {
                      let cum = 0;
                      const askList = asks
                        .slice(0, 30)
                        .map((x) => {
                          cum += x.q;
                          return { x, cum };
                        })
                        .reverse();

                      return askList.map(({ x, cum: cVal }) => {
                        const w = ((cVal / maxCum) * 100).toFixed(1);
                        const isMax = x === grouped.maxAsk;
                        const isCopied = copiedPrice === x.p;
                        return (
                          <tr
                            key={`ask-${x.p}`}
                            onClick={() => handlePriceClick(x.p)}
                            title="Click to copy ask price"
                            className="cursor-pointer transition-colors hover:brightness-105"
                            style={{
                              background: `linear-gradient(to right, rgba(244,63,94,${
                                isMax ? 0.36 : 0.16
                              }) ${w}%, transparent ${w}%)`,
                            }}
                          >
                            <td
                              className={`py-1 px-2.5 text-left font-semibold text-rose-600 dark:text-rose-400 ${
                                isCopied ? 'bg-blue-600/20 text-blue-500' : ''
                              }`}
                            >
                              <span className="mr-1.5 text-[10px] text-rose-500/80">ASK</span>
                              {fpx(x.p)}
                              {isMax && (
                                <span className="ml-1.5 text-[9px] uppercase tracking-wider px-1 py-0.5 rounded bg-rose-500/20 text-rose-600 dark:text-rose-300">
                                  Wall
                                </span>
                              )}
                            </td>
                            <td className="py-1 px-2.5 text-right font-medium">{fq(x.q)}</td>
                            <td className="py-1 px-2.5 text-right text-slate-500">
                              {usdCompact(x.p * x.q)}
                            </td>
                            <td className="py-1 px-2.5 text-right text-slate-400 text-[11px]">
                              {w}%
                            </td>
                          </tr>
                        );
                      });
                    })()}

                    {/* Middle: Live Spread Banner */}
                    <tr className="bg-slate-100/80 dark:bg-slate-800/80 border-y-2 border-slate-300 dark:border-slate-700 font-semibold">
                      <td colSpan={2} className="py-1.5 px-2.5 text-left text-slate-800 dark:text-slate-100">
                        Spread: {fp(spread)}{' '}
                        <span className="font-normal text-[11px] text-slate-400">
                          ({spreadBps.toFixed(2)} bps)
                        </span>
                      </td>
                      <td colSpan={2} className="py-1.5 px-2.5 text-right text-slate-600 dark:text-slate-300">
                        Mid: {midPrice ? fp(midPrice) : '—'}
                      </td>
                    </tr>

                    {/* Bids descending from spread touch */}
                    {(() => {
                      let cum = 0;
                      return bids.slice(0, 30).map((x) => {
                        cum += x.q;
                        const w = ((cum / maxCum) * 100).toFixed(1);
                        const isMax = x === grouped.maxBid;
                        const isCopied = copiedPrice === x.p;
                        return (
                          <tr
                            key={`bid-${x.p}`}
                            onClick={() => handlePriceClick(x.p)}
                            title="Click to copy bid price"
                            className="cursor-pointer transition-colors hover:brightness-105"
                            style={{
                              background: `linear-gradient(to right, rgba(16,185,129,${
                                isMax ? 0.36 : 0.16
                              }) ${w}%, transparent ${w}%)`,
                            }}
                          >
                            <td
                              className={`py-1 px-2.5 text-left font-semibold text-emerald-600 dark:text-emerald-400 ${
                                isCopied ? 'bg-blue-600/20 text-blue-500' : ''
                              }`}
                            >
                              <span className="mr-1.5 text-[10px] text-emerald-500/80">BID</span>
                              {fpx(x.p)}
                              {isMax && (
                                <span className="ml-1.5 text-[9px] uppercase tracking-wider px-1 py-0.5 rounded bg-emerald-500/20 text-emerald-600 dark:text-emerald-300">
                                  Wall
                                </span>
                              )}
                            </td>
                            <td className="py-1 px-2.5 text-right font-medium">{fq(x.q)}</td>
                            <td className="py-1 px-2.5 text-right text-slate-500">
                              {usdCompact(x.p * x.q)}
                            </td>
                            <td className="py-1 px-2.5 text-right text-slate-400 text-[11px]">
                              {w}%
                            </td>
                          </tr>
                        );
                      });
                    })()}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div
            className={`${
              showDepthCanvas ? 'xl:col-span-7' : 'w-full'
            } flex items-center justify-center h-[300px] xl:h-[330px] border border-dashed border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-400`}
          >
            Waiting for grouped order book levels…
          </div>
        )}
      </div>
    </section>
  );
};

/* ==================== RECENT TRADES & MULTI-SOURCE CRYPTO WHALE ORDERS ==================== */
type WhaleExchange = 'Binance Spot' | 'Binance Fut' | 'OKX' | 'Bybit' | 'Coinbase';

const WHALE_EXCHANGES: WhaleExchange[] = [
  'Binance Spot',
  'Binance Fut',
  'OKX',
  'Bybit',
  'Coinbase',
];

const WHALE_MULTI_PAIRS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'SUI', 'AVAX', 'LINK', 'ADA'];
const OKX_WS_PAIRS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'SUI', 'AVAX', 'LINK', 'ADA'];
const COINBASE_WS_PAIRS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'SUI', 'AVAX', 'LINK', 'ADA'];
const BINANCE_FUT_WS_SYMS = [
  'btcusdt',
  'ethusdt',
  'solusdt',
  'xrpusdt',
  'bnbusdt',
  'dogeusdt',
  'suiusdt',
  'avaxusdt',
  'linkusdt',
  'adausdt',
  'ltcusdt',
  'bchusdt',
  'nearusdt',
  'aptusdt',
  'arbusdt',
  'opusdt',
  'injusdt',
  'dotusdt',
  'uniusdt',
  'aaveusdt',
  'trxusdt',
  'atomusdt',
  'filusdt',
  'etcusdt',
  'hbarusdt',
];

const WHALE_PRESETS = [25000, 50000, 100000, 250000, 500000, 1000000];

const EX_BADGE_CLS: Record<string, string> = {
  'Binance Spot': 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  'Binance Fut': 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
  OKX: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  Bybit: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
  Coinbase: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
};

const STABLECOIN_BASES = new Set([
  'USDC',
  'USDT',
  'FDUSD',
  'TUSD',
  'BUSD',
  'DAI',
  'USDE',
  'USDS',
  'USDP',
  'USDD',
  'GUSD',
  'PYUSD',
  'FRAX',
  'LUSD',
  'SUSD',
  'CUSD',
  'CRVUSD',
  'GHO',
  'USD1',
  'RLUSD',
  'BFUSD',
  'XUSD',
  'EUSD',
  'ZUSD',
  'USDG',
  'USDJ',
  'PAX',
  'HUSD',
  'AEUR',
  'EURI',
  'EURC',
  'EURT',
  'EURS',
  'USTC',
]);

function isExcludedWhaleStablecoin(pair: string, price: number): boolean {
  const clean = pair.replace(/(?:USDT|USDC|FDUSD|TUSD|BUSD|USD)$/i, '').toUpperCase();
  if (STABLECOIN_BASES.has(clean) || STABLECOIN_BASES.has(pair.toUpperCase())) return true;
  if (price >= 0.97 && price <= 1.03) return true;
  return false;
}

function mergeWhaleRows(prev: RecentTradeRow[], incoming: RecentTradeRow[]): RecentTradeRow[] {
  const validIncoming = incoming.filter((r) => !isExcludedWhaleStablecoin(r.pair, r.p));
  if (!validIncoming.length) return prev;
  const map = new Map<string, RecentTradeRow>();
  for (const r of validIncoming) {
    map.set(`${r.ex}:${r.pair}:${r.id}`, r);
  }
  for (const r of prev) {
    if (isExcludedWhaleStablecoin(r.pair, r.p)) continue;
    const k = `${r.ex}:${r.pair}:${r.id}`;
    if (!map.has(k)) map.set(k, r);
  }
  return Array.from(map.values())
    .sort((a, b) => b.t - a.t)
    .slice(0, 300);
}

interface TradesAndWhalesProps {
  sym: string;
  src: SymbolSource;
  market: 'spot' | 'fut';
  active: boolean;
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  onSelectPrice?: (price: number) => void;
  viewMode?: 'both' | 'trades' | 'whales';
  className?: string;
}

export const TradesAndWhalesPanel: React.FC<TradesAndWhalesProps> = ({
  sym,
  src,
  market,
  active,
  onSelectSymbol,
  onSelectPrice,
  viewMode = 'both',
  className = '',
}) => {
  const [recentTrades, setRecentTrades] = useState<RecentTradeRow[]>([]);
  const [whales, setWhales] = useState<RecentTradeRow[]>([]);
  const [isPaused, setIsPaused] = useState(false);
  const pausedBufferRef = useRef<RecentTradeRow[]>([]);
  const isPausedRef = useRef(false);
  isPausedRef.current = isPaused;
  const [copiedPrice, setCopiedPrice] = useState<number | null>(null);

  const [trMode, setTrMode] = useState<'all' | 'whales'>(() => {
    const sv = readStorageJson<Record<string, unknown> | null>(TW_PREFS_KEY, null);
    return sv?.trMode === 'whales' ? 'whales' : 'all';
  });
  const [trMin, setTrMin] = useState(() => {
    const sv = readStorageJson<Record<string, unknown> | null>(TW_PREFS_KEY, null);
    const v = Number(sv?.trMin);
    return sv && Number.isFinite(v) && v >= 0 ? v : 50000;
  });
  const [whMin, setWhMin] = useState(() => {
    const sv = readStorageJson<Record<string, unknown> | null>(TW_PREFS_KEY, null);
    const v = Number(sv?.whMin);
    return sv && Number.isFinite(v) && v >= 0 ? v : 50000;
  });
  const [exFilter, setExFilter] = useState<'ALL' | WhaleExchange>(() => {
    const sv = readStorageJson<Record<string, unknown> | null>(TW_PREFS_KEY, null);
    return typeof sv?.exFilter === 'string' &&
      (sv.exFilter === 'ALL' || WHALE_EXCHANGES.includes(sv.exFilter as WhaleExchange))
      ? (sv.exFilter as 'ALL' | WhaleExchange)
      : 'ALL';
  });
  const [pairFilter, setPairFilter] = useState('');
  const [liveStatus, setLiveStatus] = useState('Connecting…');

  useEffect(() => {
    writeStorageJson(TW_PREFS_KEY, { trMode, trMin, whMin, exFilter });
  }, [trMode, trMin, whMin, exFilter]);
  const [exStates, setExStates] = useState<Record<WhaleExchange, string>>({
    'Binance Spot': 'Syncing…',
    'Binance Fut': 'Syncing…',
    OKX: 'Syncing…',
    Bybit: 'Syncing…',
    Coinbase: 'Syncing…',
  });

  // Always run recent trades against selected Binance coin, or fall back to BTCUSDT so non-Binance selection still renders live trades
  const tradeSym = src === 'bn' && sym ? sym : 'BTCUSDT';
  const tradeMarket: 'spot' | 'fut' = src === 'bn' ? market : 'spot';

  // Symbol trade stream + REST snapshot (>= 120 rows buffered, minimum 10+ rows visible)
  useEffect(() => {
    if (!active || !tradeSym) {
      setLiveStatus('Idle');
      return;
    }
    let alive = true;
    let ws: WebSocket | null = null;
    let reconTimer: ReturnType<typeof setTimeout> | null = null;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    let host = 0;
    const pendingTrades: RecentTradeRow[] = [];

    const flushTrades = () => {
      flushTimer = null;
      if (!alive || !pendingTrades.length) return;
      const batch = pendingTrades.splice(0, pendingTrades.length);
      batch.reverse();
      if (isPausedRef.current) {
        pausedBufferRef.current = [...batch, ...pausedBufferRef.current].slice(0, 200);
        return;
      }
      setRecentTrades((prev) => [...batch, ...prev].slice(0, 150));
    };

    const pair = tradeSym.replace(/USDT$/, '');
    const loadSnap = async () => {
      try {
        const d = await binanceRest<
          { id: number; time: number; price: string; qty: string; isBuyerMaker: boolean }[]
        >(tradeMarket, `/trades?symbol=${tradeSym}&limit=150`);
        if (!alive) return;
        setRecentTrades(
          d
            .map((r) => ({
              ex: tradeMarket === 'fut' ? 'Binance Fut' : 'Binance Spot',
              pair,
              id: r.id,
              t: r.time,
              p: Number(r.price),
              q: Number(r.qty),
              buy: !r.isBuyerMaker,
            }))
            .sort((a, b) => b.t - a.t)
            .slice(0, 150)
        );
      } catch {
        // ignore snapshot retry
      }
    };

    const connect = () => {
      if (!alive) return;
      const hosts = MK[tradeMarket].ws;
      ws = new WebSocket(`${hosts[host % hosts.length]}/ws/${tradeSym.toLowerCase()}@trade`);
      ws.onopen = () => {
        if (alive) {
          setLiveStatus(
            `LIVE · Binance ${tradeMarket === 'fut' ? 'Futures' : 'Spot'} @trade${
              src !== 'bn' ? ' (BTCUSDT fallback)' : ''
            }`
          );
        }
      };
      ws.onmessage = (e) => {
        if (!alive) return;
        let d;
        try {
          d = JSON.parse(e.data);
        } catch {
          return;
        }
        const row: RecentTradeRow = {
          ex: tradeMarket === 'fut' ? 'Binance Fut' : 'Binance Spot',
          pair,
          id: d.t,
          t: Number(d.T || d.E || Date.now()),
          p: Number(d.p),
          q: Number(d.q),
          buy: !d.m,
        };
        if (!(row.p > 0)) return;
        pendingTrades.push(row);
        if (pendingTrades.length > 150) pendingTrades.splice(0, pendingTrades.length - 150);
        if (!flushTimer) {
          flushTimer = setTimeout(flushTrades, document.hidden ? 600 : 150);
        }
      };
      ws.onclose = () => {
        if (!alive) return;
        setLiveStatus('Reconnecting…');
        reconTimer = setTimeout(() => {
          host++;
          connect();
        }, 2000);
      };
    };

    loadSnap();
    connect();
    return () => {
      alive = false;
      if (reconTimer) clearTimeout(reconTimer);
      if (flushTimer) clearTimeout(flushTimer);
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.close();
      }
    };
  }, [tradeSym, tradeMarket, src, active]);

  // Independent Multi-Exchange Crypto Whale Feed (never resets when selected coin/src changes!)
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const sockets: WebSocket[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const intervals: ReturnType<typeof setInterval>[] = [];

    const setExState = (ex: WhaleExchange, text: string) => {
      if (!alive) return;
      setExStates((prev) => (prev[ex] === text ? prev : { ...prev, [ex]: text }));
    };

    const pushBatch = (rows: RecentTradeRow[]) => {
      if (!alive || !rows.length) return;
      setWhales((prev) => mergeWhaleRows(prev, rows));
    };

    // 1. Multi-exchange REST aggregator (/api/crypto-whales) for immediate history + cross-exchange backfill
    let lastServerWhaleAt = 0;
    const fetchServerWhales = async (force = false) => {
      if (!force && document.hidden) return;
      if (!force && Date.now() - lastServerWhaleAt < 10_000) return;
      try {
        const json = await cachedFetchJson<{
          whales?: RecentTradeRow[];
          sources?: Record<string, { ok?: boolean; count?: number }>;
        }>('/api/crypto-whales?minUsd=10000', {
          ttlMs: 12_000,
          force: false,
        });
        if (!alive) return;
        lastServerWhaleAt = Date.now();
        if (Array.isArray(json.whales) && json.whales.length) {
          pushBatch(json.whales);
        }
        if (json.sources) {
          for (const ex of WHALE_EXCHANGES) {
            const st = json.sources[ex];
            if (st?.ok) {
              setExStates((prev) => ({
                ...prev,
                [ex]: prev[ex].startsWith('LIVE') ? prev[ex] : `REST OK (${st.count})`,
              }));
            }
          }
        }
      } catch {
        // live WebSockets still stream independently
      }
    };

    fetchServerWhales(true);
    intervals.push(setInterval(() => fetchServerWhales(false), 15_000));
    const onWhaleVis = () => {
      if (!document.hidden) fetchServerWhales(false);
    };
    document.addEventListener('visibilitychange', onWhaleVis);

    // 2. Source 1: Binance Spot all-USDT @aggTrade WS
    const startBinanceSpot = async () => {
      try {
        const [info, tickers] = await Promise.all([
          binanceRest<{ symbols: { symbol: string; status: string; quoteAsset: string }[] }>(
            'spot',
            '/exchangeInfo'
          ),
          binanceRest<{ symbol: string; lastPrice?: string }[]>('spot', '/ticker/24hr'),
        ]);
        if (!alive) return;
        const okSet = new Set(
          info.symbols
            .filter((q) => q.status === 'TRADING' && q.quoteAsset === 'USDT')
            .map((q) => q.symbol)
        );
        const list = tickers
          .filter((r) => {
            if (!okSet.has(r.symbol)) return false;
            const base = r.symbol.replace(/USDT$/, '');
            const lp = Number(r.lastPrice);
            return !isExcludedWhaleStablecoin(base, Number.isFinite(lp) ? lp : 0);
          })
          .map((r) => r.symbol.toLowerCase());
        const ws = new WebSocket(`${MK.spot.ws[0]}/ws`);
        sockets.push(ws);
        ws.onopen = async () => {
          let count = 0;
          for (let i = 0; i < list.length; i += 100) {
            if (!alive || ws.readyState !== 1) return;
            const params = list.slice(i, i + 100).map((s) => `${s}@aggTrade`);
            ws.send(JSON.stringify({ method: 'SUBSCRIBE', params, id: i + 1 }));
            count += params.length;
            setExState('Binance Spot', `LIVE (${count})`);
            await new Promise((r) => setTimeout(r, 250));
          }
        };
        ws.onmessage = (e) => {
          if (!alive) return;
          try {
            const d = JSON.parse(e.data);
            if (d.e !== 'aggTrade') return;
            const p = Number(d.p);
            const q = Number(d.q);
            const pair = String(d.s).replace(/USDT$/, '');
            if (!(p * q >= 10000) || isExcludedWhaleStablecoin(pair, p)) return;
            pushBatch([
              {
                ex: 'Binance Spot',
                pair,
                id: `bns-${d.s}-${d.a}`,
                t: Number(d.T),
                p,
                q,
                buy: !d.m,
              },
            ]);
          } catch {
            // ignore
          }
        };
        ws.onclose = () => {
          if (alive) setExState('Binance Spot', 'REST fallback');
        };
      } catch {
        setExState('Binance Spot', 'REST fallback');
      }
    };

    // 3. Source 2: Binance USD-M Futures @aggTrade WS
    const startBinanceFut = () => {
      try {
        const ws = new WebSocket(`${MK.fut.ws[0]}/ws`);
        sockets.push(ws);
        ws.onopen = () => {
          if (!alive || ws.readyState !== 1) return;
          const params = BINANCE_FUT_WS_SYMS.map((s) => `${s}@aggTrade`);
          ws.send(JSON.stringify({ method: 'SUBSCRIBE', params, id: 1 }));
          setExState('Binance Fut', `LIVE (${params.length})`);
        };
        ws.onmessage = (e) => {
          if (!alive) return;
          try {
            const d = JSON.parse(e.data);
            if (d.e !== 'aggTrade') return;
            const p = Number(d.p);
            const q = Number(d.q);
            if (!(p * q >= 10000)) return;
            pushBatch([
              {
                ex: 'Binance Fut',
                pair: String(d.s).replace(/USDT$/, ''),
                id: `bnf-${d.s}-${d.a}`,
                t: Number(d.T),
                p,
                q,
                buy: !d.m,
              },
            ]);
          } catch {
            // ignore
          }
        };
        ws.onclose = () => {
          if (alive) setExState('Binance Fut', 'REST fallback');
        };
      } catch {
        setExState('Binance Fut', 'REST fallback');
      }
    };

    // 4. Source 3: OKX Spot Public Trades WS
    const startOkx = () => {
      try {
        const ws = new WebSocket('wss://ws.okx.com:8443/ws/v5/public');
        sockets.push(ws);
        ws.onopen = () => {
          if (!alive || ws.readyState !== 1) return;
          ws.send(
            JSON.stringify({
              op: 'subscribe',
              args: OKX_WS_PAIRS.map((b) => ({ channel: 'trades', instId: `${b}-USDT` })),
            })
          );
          setExState('OKX', `LIVE (${OKX_WS_PAIRS.length})`);
        };
        ws.onmessage = (e) => {
          if (!alive) return;
          try {
            const msg = JSON.parse(e.data);
            if (!Array.isArray(msg.data)) return;
            const rows: RecentTradeRow[] = [];
            for (const r of msg.data) {
              const p = Number(r.px);
              const q = Number(r.sz);
              if (!(p * q >= 10000)) continue;
              const pair = String(r.instId || msg.arg?.instId || '').replace(/-USDT$/, '');
              rows.push({
                ex: 'OKX',
                pair,
                id: `okx-${pair}-${r.tradeId}`,
                t: Number(r.ts),
                p,
                q,
                buy: String(r.side).toLowerCase() === 'buy',
              });
            }
            pushBatch(rows);
          } catch {
            // ignore
          }
        };
        ws.onclose = () => {
          if (alive) setExState('OKX', 'REST fallback');
        };
      } catch {
        setExState('OKX', 'REST fallback');
      }
    };

    // 5. Source 4: Bybit Linear Public Trade WS
    const startBybit = () => {
      try {
        const ws = new WebSocket('wss://stream.bybit.com/v5/public/linear');
        sockets.push(ws);
        ws.onopen = () => {
          if (!alive || ws.readyState !== 1) return;
          ws.send(
            JSON.stringify({
              op: 'subscribe',
              args: WHALE_MULTI_PAIRS.map((b) => `publicTrade.${b}USDT`),
            })
          );
          setExState('Bybit', `LIVE (${WHALE_MULTI_PAIRS.length})`);
        };
        intervals.push(
          setInterval(() => {
            if (ws.readyState === 1) ws.send(JSON.stringify({ op: 'ping' }));
          }, 20_000)
        );
        ws.onmessage = (e) => {
          if (!alive) return;
          try {
            const msg = JSON.parse(e.data);
            if (!Array.isArray(msg.data)) return;
            const rows: RecentTradeRow[] = [];
            for (const r of msg.data) {
              const p = Number(r.p);
              const q = Number(r.v);
              if (!(p * q >= 10000)) continue;
              const pair = String(r.s || '').replace(/USDT$/, '');
              rows.push({
                ex: 'Bybit',
                pair,
                id: `bybit-${pair}-${r.i}`,
                t: Number(r.T),
                p,
                q,
                buy: String(r.S).toLowerCase() === 'buy',
              });
            }
            pushBatch(rows);
          } catch {
            // ignore
          }
        };
        ws.onclose = () => {
          if (alive) setExState('Bybit', 'REST fallback');
        };
      } catch {
        setExState('Bybit', 'REST fallback');
      }
    };

    // 6. Source 5: Coinbase Exchange Public Matches WS
    const startCoinbase = () => {
      try {
        const ws = new WebSocket('wss://ws-feed.exchange.coinbase.com');
        sockets.push(ws);
        ws.onopen = () => {
          if (!alive || ws.readyState !== 1) return;
          ws.send(
            JSON.stringify({
              type: 'subscribe',
              product_ids: COINBASE_WS_PAIRS.map((b) => `${b}-USD`),
              channels: ['matches'],
            })
          );
          setExState('Coinbase', `LIVE (${COINBASE_WS_PAIRS.length})`);
        };
        ws.onmessage = (e) => {
          if (!alive) return;
          try {
            const r = JSON.parse(e.data);
            if (r.type !== 'match' && r.type !== 'last_match') return;
            const p = Number(r.price);
            const q = Number(r.size);
            if (!(p * q >= 10000)) return;
            const pair = String(r.product_id || '').replace(/-USD$/, '');
            const t = Date.parse(r.time) || Date.now();
            pushBatch([
              {
                ex: 'Coinbase',
                pair,
                id: `cb-${pair}-${r.trade_id}`,
                t,
                p,
                q,
                buy: String(r.side).toLowerCase() === 'sell',
              },
            ]);
          } catch {
            // ignore
          }
        };
        ws.onclose = () => {
          if (alive) setExState('Coinbase', 'REST fallback');
        };
      } catch {
        setExState('Coinbase', 'REST fallback');
      }
    };

    startBinanceSpot();
    startBinanceFut();
    startOkx();
    startBybit();
    startCoinbase();

    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onWhaleVis);
      for (const t of timers) clearTimeout(t);
      for (const iv of intervals) clearInterval(iv);
      for (const s of sockets) {
        try {
          s.onopen = null;
          s.onmessage = null;
          s.onclose = null;
          s.close();
        } catch {
          // ignore
        }
      }
    };
  }, [active]);

  const shownTrades = recentTrades.filter((r) => trMode === 'all' || r.p * r.q >= trMin);
  const pairNeedle = pairFilter.trim().toUpperCase();
  const shownWhales = whales.filter((r) => {
    if (isExcludedWhaleStablecoin(r.pair, r.p)) return false;
    if (r.p * r.q < whMin) return false;
    if (exFilter !== 'ALL' && r.ex !== exFilter) return false;
    if (pairNeedle && !r.pair.toUpperCase().includes(pairNeedle)) return false;
    return true;
  });

  const activeSourceCount = WHALE_EXCHANGES.filter(
    (ex) => exStates[ex]?.startsWith('LIVE') || exStates[ex]?.startsWith('REST OK')
  ).length;

  const handleTogglePause = () => {
    if (isPaused) {
      if (pausedBufferRef.current.length > 0) {
        setRecentTrades((prev) => [...pausedBufferRef.current, ...prev].slice(0, 150));
        pausedBufferRef.current = [];
      }
      setIsPaused(false);
    } else {
      setIsPaused(true);
    }
  };

  const handlePriceClick = (price: number) => {
    try {
      navigator.clipboard?.writeText(String(price));
      setCopiedPrice(price);
      setTimeout(() => setCopiedPrice((prev) => (prev === price ? null : prev)), 1500);
    } catch {
      // ignore
    }
    if (onSelectPrice) onSelectPrice(price);
  };

  // Trade speed and aggression calculations
  const tradeStats = useMemo(() => {
    if (recentTrades.length < 2) return { pace: 0, buyPct: 50, netVol: 0 };
    const latestTime = recentTrades[0].t;
    const oldestTime = recentTrades[recentTrades.length - 1].t;
    const spanSec = Math.max(1, (latestTime - oldestTime) / 1000);
    const pace = Number((recentTrades.length / spanSec).toFixed(1));
    let buyVol = 0;
    let sellVol = 0;
    for (const r of recentTrades) {
      const usd = r.p * r.q;
      if (r.buy) buyVol += usd;
      else sellVol += usd;
    }
    const totalVol = buyVol + sellVol;
    const buyPct = totalVol > 0 ? (buyVol / totalVol) * 100 : 50;
    const netVol = buyVol - sellVol;
    return { pace, buyPct, netVol };
  }, [recentTrades]);

  // Whale net flow calculations across visible filtered prints
  const whaleStats = useMemo(() => {
    let buySum = 0;
    let sellSum = 0;
    for (const r of shownWhales) {
      const usd = r.p * r.q;
      if (r.buy) buySum += usd;
      else sellSum += usd;
    }
    const net = buySum - sellSum;
    const total = buySum + sellSum;
    const buyPct = total > 0 ? (buySum / total) * 100 : 50;
    return { net, total, buyPct };
  }, [shownWhales]);

  const showRecentTrades = viewMode === 'both' || viewMode === 'trades';
  const showWhaleOrders = viewMode === 'both' || viewMode === 'whales';

  return (
    <div
      className={`grid grid-cols-1 ${
        viewMode === 'both' ? 'xl:grid-cols-12' : 'xl:grid-cols-1'
      } gap-4 ${className}`}
    >
      {/* SECTION 1: Selected Pair Recent Trades */}
      {showRecentTrades && (
        <section
          className={`${
            viewMode === 'both' ? 'xl:col-span-5' : 'w-full'
          } td-card p-4 space-y-2.5 min-w-0`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Recent trades ({tradeSym})
                </h3>
                {isPaused && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 animate-pulse">
                    <Pause className="w-2.5 h-2.5" /> PAUSED ({pausedBufferRef.current.length} queued)
                  </span>
                )}
                {copiedPrice != null && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-600/15 text-blue-600 dark:text-blue-400 border border-blue-500/30">
                    <Check className="w-2.5 h-2.5" /> {fp(copiedPrice)}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400 mt-0.5">
                <span>{liveStatus}</span>
                <span>·</span>
                <span className="text-slate-700 dark:text-slate-200 font-semibold">
                  ⚡ {tradeStats.pace}/s
                </span>
                <span>·</span>
                <span
                  className={
                    tradeStats.buyPct >= 50
                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                      : 'text-rose-600 dark:text-rose-400 font-semibold'
                  }
                >
                  {tradeStats.buyPct.toFixed(0)}% Buy
                </span>
                <span>·</span>
                <span
                  className={
                    tradeStats.netVol >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  Net {tradeStats.netVol >= 0 ? '+' : ''}
                  {usdCompact(tradeStats.netVol)}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              {/* Pause / Resume Button */}
              <button
                type="button"
                onClick={handleTogglePause}
                title={isPaused ? 'Resume live trade stream' : 'Pause trade stream to inspect'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                  isPaused
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {isPaused ? <Play className="w-3 h-3 text-amber-600" /> : <Pause className="w-3 h-3 text-slate-400" />}
                <span>{isPaused ? 'Resume' : 'Pause'}</span>
              </button>

              <select
                value={trMode}
                onChange={(e) => setTrMode(e.target.value as 'all' | 'whales')}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              >
                <option value="all">All trades</option>
                <option value="whales">Large only</option>
              </select>
              {trMode === 'whales' && (
                <input
                  type="number"
                  value={trMin}
                  step={5000}
                  onChange={(e) => setTrMin(Number(e.target.value) || 0)}
                  className="w-20 px-2 py-1 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              )}
            </div>
          </div>

          {/* Quick Trade Filter Pills (All, >=$1k, >=$5k, >=$10k, >=$50k) */}
          <div className="flex items-center gap-1 pt-1 overflow-x-auto text-[11px] font-mono">
            <span className="text-slate-400 mr-1 shrink-0">Filter:</span>
            {[
              { label: 'All', mode: 'all' as const, min: 0 },
              { label: '≥$1k', mode: 'whales' as const, min: 1000 },
              { label: '≥$5k', mode: 'whales' as const, min: 5000 },
              { label: '≥$10k', mode: 'whales' as const, min: 10000 },
              { label: '≥$50k', mode: 'whales' as const, min: 50000 },
            ].map((p) => {
              const activePill = trMode === p.mode && (p.mode === 'all' || trMin === p.min);
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setTrMode(p.mode);
                    if (p.mode === 'whales') setTrMin(p.min);
                  }}
                  className={`px-2 py-0.5 rounded cursor-pointer transition-colors whitespace-nowrap ${
                    activePill
                      ? 'bg-blue-600 text-white font-semibold'
                      : 'border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div
            className={`${
              viewMode === 'trades' ? 'h-[500px]' : 'h-[380px] min-h-[360px]'
            } overflow-y-auto rounded-lg border border-slate-200/70 dark:border-slate-800/80`}
          >
            <table className="w-full text-xs font-mono tabular-nums">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-1.5 px-2 text-left">Time</th>
                  <th className="py-1.5 px-2 text-right">Price</th>
                  <th className="py-1.5 px-2 text-right">Qty</th>
                  <th className="py-1.5 px-2 text-right">USD</th>
                  <th className="py-1.5 px-2 text-right">Side</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {shownTrades.slice(0, 150).map((r, idx) => {
                  const isCopied = copiedPrice === r.p;
                  return (
                    <tr
                      key={`${r.id}-${idx}`}
                      onClick={() => handlePriceClick(r.p)}
                      title="Click to copy price"
                      className="cursor-pointer hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-1.5 px-2 text-slate-500 whitespace-nowrap">{istStamp(r.t)}</td>
                      <td
                        className={`py-1.5 px-2 text-right whitespace-nowrap font-medium ${
                          isCopied ? 'bg-blue-600/20 text-blue-500' : ''
                        }`}
                      >
                        {tickFmt(r.p)}
                      </td>
                      <td className="py-1.5 px-2 text-right whitespace-nowrap">{qtyFmt(r.q)}</td>
                      <td className="py-1.5 px-2 text-right whitespace-nowrap font-semibold">
                        {usdCompact(r.p * r.q)}
                      </td>
                      <td
                        className={`py-1.5 px-2 text-right font-semibold whitespace-nowrap ${
                          r.buy
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {r.buy ? 'Buy' : 'Sell'}
                      </td>
                    </tr>
                  );
                })}
                {!shownTrades.length && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-400">
                      Waiting for trades…
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SECTION 2: Independent Multi-Exchange Crypto Whale Orders */}
      {showWhaleOrders && (
        <section
          className={`${
            viewMode === 'both' ? 'xl:col-span-7' : 'w-full'
          } td-card p-4 space-y-2.5 min-w-0`}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Multi-Exchange Crypto Whale Orders
                </h3>
                <span className="text-[11px] font-mono font-semibold text-blue-600 dark:text-blue-400">
                  {activeSourceCount}/5 Sources · Market-Wide
                </span>
                {copiedPrice != null && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-600/15 text-blue-600 dark:text-blue-400 border border-blue-500/30">
                    <Check className="w-2.5 h-2.5" /> {fp(copiedPrice)}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400 mt-0.5">
                <span>Net Flow (Buffer):</span>
                <span
                  className={`font-semibold ${
                    whaleStats.net >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {whaleStats.net >= 0 ? '+' : ''}
                  {usdCompact(whaleStats.net)}
                </span>
                <span className="text-slate-400 text-[10px]">
                  ({whaleStats.buyPct.toFixed(0)}% Buy)
                </span>
                <span>·</span>
                <span>Click coin to open chart</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <select
                value={exFilter}
                onChange={(e) => setExFilter(e.target.value as 'ALL' | WhaleExchange)}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs"
                title="Filter whale orders by exchange source"
              >
                <option value="ALL">All Sources ({WHALE_EXCHANGES.length})</option>
                {WHALE_EXCHANGES.map((ex) => (
                  <option key={ex} value={ex}>
                    {ex}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Coin (e.g. BTC)"
                value={pairFilter}
                onChange={(e) => setPairFilter(e.target.value)}
                className="w-24 px-2 py-1 font-mono uppercase rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs"
                title="Filter by coin ticker (e.g. BTC, ETH, SOL)"
              />
              <select
                value={WHALE_PRESETS.includes(whMin) ? String(whMin) : 'custom'}
                onChange={(e) => {
                  if (e.target.value !== 'custom') setWhMin(Number(e.target.value));
                }}
                className="px-2 py-1 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs"
              >
                {WHALE_PRESETS.map((v) => (
                  <option key={v} value={v}>
                    ≥ {usdCompact(v)}
                  </option>
                ))}
                {!WHALE_PRESETS.includes(whMin) && <option value="custom">Custom</option>}
              </select>
              <input
                type="number"
                step={10000}
                min={10000}
                value={whMin}
                onChange={(e) => setWhMin(Math.max(0, Number(e.target.value) || 0))}
                className="w-24 px-2 py-1 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs"
                title="Minimum USD notional threshold"
              />
            </div>
          </div>

          {/* Multi-source live telemetry strip + Threshold presets */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {WHALE_EXCHANGES.map((ex) => {
                const st = exStates[ex] || 'Syncing…';
                const isOk = st.startsWith('LIVE') || st.startsWith('REST OK');
                const selected = exFilter === ex;
                return (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => setExFilter(selected ? 'ALL' : ex)}
                    className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                      selected
                        ? 'ring-1 ring-blue-500 ' + (EX_BADGE_CLS[ex] || '')
                        : isOk
                        ? EX_BADGE_CLS[ex] || ''
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-400 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {ex}: {st}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <span className="text-slate-400 mr-1">Presets:</span>
              {[25000, 50000, 100000, 250000].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setWhMin(val)}
                  className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                    whMin === val
                      ? 'bg-blue-600 text-white font-bold'
                      : 'border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  ≥{usdCompact(val)}
                </button>
              ))}
            </div>
          </div>

          <div
            className={`${
              viewMode === 'whales' ? 'h-[500px]' : 'h-[348px] min-h-[348px]'
            } overflow-y-auto rounded-lg border border-slate-200/70 dark:border-slate-800/80`}
          >
            <table className="w-full text-xs font-mono tabular-nums">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-1.5 px-2 text-left">Time</th>
                  <th className="py-1.5 px-2 text-left">Source</th>
                  <th className="py-1.5 px-2 text-left">Coin</th>
                  <th className="py-1.5 px-2 text-right">Price</th>
                  <th className="py-1.5 px-2 text-right">Notional</th>
                  <th className="py-1.5 px-2 text-right">Side</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {shownWhales.slice(0, 150).map((r, idx) => {
                  const isCopied = copiedPrice === r.p;
                  return (
                    <tr
                      key={`${r.ex}-${r.pair}-${r.id}-${idx}`}
                      onClick={() => {
                        handlePriceClick(r.p);
                      }}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/45 cursor-pointer transition-colors"
                      title="Click row to copy price"
                    >
                      <td className="py-1.5 px-2 text-slate-500 whitespace-nowrap">{istStamp(r.t)}</td>
                      <td className="py-1.5 px-2 whitespace-nowrap">
                        <span
                          className={`inline-block text-[10px] px-1.5 py-0.5 rounded border ${
                            EX_BADGE_CLS[r.ex] ||
                            'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                          }`}
                        >
                          {r.ex}
                        </span>
                      </td>
                      <td className="py-1.5 px-2 font-semibold whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onSelectSymbol && r.pair) {
                              onSelectSymbol(`${r.pair.replace(/USDT$|USD$/, '')}USDT`, 'bn');
                            }
                          }}
                          className="hover:underline text-blue-600 dark:text-blue-400 font-bold cursor-pointer"
                          title={`Open ${r.pair} chart`}
                        >
                          {r.pair}
                        </button>
                      </td>
                      <td
                        className={`py-1.5 px-2 text-right whitespace-nowrap ${
                          isCopied ? 'bg-blue-600/20 text-blue-500 font-bold' : ''
                        }`}
                      >
                        {tickFmt(r.p)}
                      </td>
                      <td className="py-1.5 px-2 text-right font-bold whitespace-nowrap">
                        {usdCompact(r.p * r.q)}
                      </td>
                      <td
                        className={`py-1.5 px-2 text-right font-semibold whitespace-nowrap ${
                          r.buy
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {r.buy ? 'Buy' : 'Sell'}
                      </td>
                    </tr>
                  );
                })}
                {!shownWhales.length && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      Waiting for multi-exchange whale prints ≥ {usdCompact(whMin)}…
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
