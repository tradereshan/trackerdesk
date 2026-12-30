import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, BarChart2, Layers, Waves } from 'lucide-react';
import { SymbolSource } from '../types';
import { MK, binanceRest } from '../services/marketApi';
import { istStamp, readStorageJson, tickFmt, usdCompact, writeStorageJson } from '../utils/format';
import { cachedFetchJson } from '../utils/networkCache';

interface DepthPoint {
  t: number;
  imbalance: number; // -100 .. +100
  bidUsd: number;
  askUsd: number;
  bidQty: number;
  askQty: number;
  mid: number;
  spreadBps: number;
  bestBid: number;
  bestAsk: number;
  maxBidWall: { p: number; usd: number } | null;
  maxAskWall: { p: number; usd: number } | null;
}

export interface WhalePrintPoint {
  id: string;
  ex: string;
  t: number;
  p: number;
  q: number;
  usd: number;
  buy: boolean;
}

interface AggTradeItem extends WhalePrintPoint {}

interface LiveOrderFlowChartsProps {
  sym: string;
  src: SymbolSource;
  market: 'spot' | 'fut';
  theme: 'slate' | 'paper';
  active: boolean;
  showImbalance: boolean;
  showTradesAnalysis: boolean;
  showWhaleRolling: boolean;
  onWhalePrintsChange?: (prints: WhalePrintPoint[]) => void;
}

const OB_WINDOWS = [
  { id: 60, label: '1m' },
  { id: 300, label: '5m' },
  { id: 900, label: '15m' },
] as const;

const TRADE_WINDOWS = [
  { id: 60, label: '1m' },
  { id: 300, label: '5m' },
  { id: 900, label: '15m' },
  { id: 0, label: 'All' },
] as const;

const WHALE_WINDOWS = [
  { id: 60, label: '1m' },
  { id: 300, label: '5m' },
  { id: 900, label: '15m' },
  { id: 1800, label: '30m' },
  { id: 3600, label: '1h' },
] as const;

const WHALE_THRESHOLDS = [10000, 25000, 50000, 100000, 250000] as const;

function getFlowColors() {
  const cs = getComputedStyle(document.documentElement);
  const dark = document.documentElement.classList.contains('dark');
  return {
    up: cs.getPropertyValue('--up').trim() || (dark ? '#10b981' : '#059669'),
    down: cs.getPropertyValue('--down').trim() || (dark ? '#ef4444' : '#dc2626'),
    mute: cs.getPropertyValue('--mute').trim() || (dark ? '#94a3b8' : '#64748b'),
    line: cs.getPropertyValue('--line').trim() || (dark ? '#1e293b' : '#e2e8f0'),
    acc: cs.getPropertyValue('--accent').trim() || '#f59e0b',
    acc2: cs.getPropertyValue('--accent2').trim() || '#3b82f6',
    tx: cs.getPropertyValue('--text').trim() || (dark ? '#f1f5f9' : '#0f172a'),
    bg: cs.getPropertyValue('--chart').trim() || (dark ? '#0b0f17' : '#ffffff'),
  };
}

function sizeTier(usd: number): { label: string; cls: string } {
  if (usd >= 50000) return { label: 'Whale', cls: 'text-amber-600 dark:text-amber-400 font-bold' };
  if (usd >= 10000) return { label: 'Large', cls: 'text-blue-600 dark:text-blue-400 font-semibold' };
  if (usd >= 1000) return { label: 'Mid', cls: 'text-slate-600 dark:text-slate-300' };
  return { label: 'Small', cls: 'text-slate-400' };
}

export const LiveOrderFlowCharts: React.FC<LiveOrderFlowChartsProps> = ({
  sym,
  src,
  market,
  theme,
  active,
  showImbalance,
  showTradesAnalysis,
  showWhaleRolling,
  onWhalePrintsChange,
}) => {
  const anyVisible = showImbalance || showTradesAnalysis || showWhaleRolling;

  // Live stream states
  const [resolvedMkt, setResolvedMkt] = useState<'spot' | 'fut'>(market);
  const [streamStatus, setStreamStatus] = useState('Connecting…');
  const [depthHistory, setDepthHistory] = useState<DepthPoint[]>([]);
  const [latestDepth, setLatestDepth] = useState<DepthPoint | null>(null);
  const [trades, setTrades] = useState<AggTradeItem[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Interactive controls (persisted across Chart <-> Markets tab switches)
  const FLOW_PREFS_KEY = 'trackerdesk-orderflow-prefs-v1';
  const readFlowPrefs = () => readStorageJson<Record<string, unknown>>(FLOW_PREFS_KEY, {});
  const [obWindowSec, setObWindowSec] = useState<number>(() => {
    const v = Number(readFlowPrefs().obWindowSec);
    return [60, 300, 900, 1800].includes(v) ? v : 300;
  });
  const [obMetricMode, setObMetricMode] = useState<'usd' | 'qty'>(() =>
    readFlowPrefs().obMetricMode === 'qty' ? 'qty' : 'usd'
  );
  const [trWindowSec, setTrWindowSec] = useState<number>(() => {
    const v = Number(readFlowPrefs().trWindowSec);
    return [60, 300, 900, 0].includes(v) ? v : 300;
  });
  const [trMinFilter, setTrMinFilter] = useState<number>(() => {
    const v = Number(readFlowPrefs().trMinFilter);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  });
  const [whWindowSec, setWhWindowSec] = useState<number>(() => {
    const v = Number(readFlowPrefs().whWindowSec);
    return [60, 300, 900, 1800, 3600].includes(v) ? v : 900;
  });
  const [whMinUsd, setWhMinUsd] = useState<number>(() => {
    const v = Number(readFlowPrefs().whMinUsd);
    return Number.isFinite(v) && v >= 1000 ? v : 25000;
  });
  const [whVenueFilter, setWhVenueFilter] = useState<'all' | 'binance'>(() =>
    readFlowPrefs().whVenueFilter === 'binance' ? 'binance' : 'all'
  );

  useEffect(() => {
    writeStorageJson(FLOW_PREFS_KEY, {
      obWindowSec,
      obMetricMode,
      trWindowSec,
      trMinFilter,
      whWindowSec,
      whMinUsd,
      whVenueFilter,
    });
  }, [obWindowSec, obMetricMode, trWindowSec, trMinFilter, whWindowSec, whMinUsd, whVenueFilter]);

  // Hover states
  const [obHoverIdx, setObHoverIdx] = useState<number | null>(null);
  const [trHoverIdx, setTrHoverIdx] = useState<number | null>(null);
  const [whHoverBucketIdx, setWhHoverBucketIdx] = useState<number | null>(null);
  const [whUsdHoverBucketIdx, setWhUsdHoverBucketIdx] = useState<number | null>(null);

  // Canvas refs
  const obCanvasRef = useRef<HTMLCanvasElement>(null);
  const trCanvasRef = useRef<HTMLCanvasElement>(null);
  const whCanvasRef = useRef<HTMLCanvasElement>(null);
  const whUsdCanvasRef = useRef<HTMLCanvasElement>(null);

  // Mutable live refs for throttling React commits without losing 100ms ticks
  const tradesMapRef = useRef<Map<string, AggTradeItem>>(new Map());
  const depthHistRef = useRef<DepthPoint[]>([]);
  const latestDepthRef = useRef<DepthPoint | null>(null);
  const lastDepthSampleAtRef = useRef(0);

  // Reset buffers when selected symbol changes
  useEffect(() => {
    tradesMapRef.current = new Map();
    depthHistRef.current = [];
    latestDepthRef.current = null;
    lastDepthSampleAtRef.current = 0;
    setDepthHistory([]);
    setLatestDepth(null);
    setTrades([]);
    setObHoverIdx(null);
    setTrHoverIdx(null);
    setWhHoverBucketIdx(null);
    setWhUsdHoverBucketIdx(null);
  }, [sym, market, src]);

  // Periodic 1s clock tick so rolling windows slide visually even between sparse whale prints
  useEffect(() => {
    if (!active || !anyVisible || src !== 'bn') return;
    const iv = setInterval(() => {
      if (!document.hidden) setNowTick(Date.now());
    }, 1000);
    return () => clearInterval(iv);
  }, [active, anyVisible, src]);

  // Combined Binance REST bootstrap + 100ms depth20 + aggTrade WS + symbol-filtered cross-exchange whales
  useEffect(() => {
    if (!active || !anyVisible || src !== 'bn' || !sym) {
      setStreamStatus(src !== 'bn' ? 'Live order flow is available for Binance crypto pairs.' : 'Paused');
      return;
    }

    let alive = true;
    let ws: WebSocket | null = null;
    let reconTimer: ReturnType<typeof setTimeout> | null = null;
    let flushTimer: ReturnType<typeof setInterval> | null = null;
    let multiWhaleTimer: ReturnType<typeof setInterval> | null = null;
    let wsHostIdx = 0;
    let activeMkt: 'spot' | 'fut' = market;
    let dirtyTrades = false;

    const cleanSym = sym.trim().toUpperCase();
    const baseAsset = cleanSym.replace(/(?:USDT|USDC|FDUSD|BUSD)$/i, '');

    const addTrades = (incoming: AggTradeItem[]) => {
      if (!incoming.length) return;
      const m = tradesMapRef.current;
      for (const item of incoming) {
        if (!item.p || !item.q) continue;
        m.set(item.id, item);
      }
      if (m.size > 6500) {
        const sorted = Array.from(m.values())
          .sort((a, b) => b.t - a.t)
          .slice(0, 5000);
        tradesMapRef.current = new Map(sorted.map((r) => [r.id, r]));
      }
      dirtyTrades = true;
    };

    const flushTradesState = () => {
      if (!alive || !dirtyTrades) return;
      dirtyTrades = false;
      const cutoff = Date.now() - 3600 * 1000;
      const list = Array.from(tradesMapRef.current.values())
        .filter((x) => x.t >= cutoff)
        .sort((a, b) => b.t - a.t);
      setTrades(list);
    };

    const parseDepthSnapshot = (
      bidsRaw: [string, string][],
      asksRaw: [string, string][],
      ts: number
    ): DepthPoint | null => {
      let bidUsd = 0;
      let askUsd = 0;
      let bidQty = 0;
      let askQty = 0;
      let bestBid = 0;
      let bestAsk = 0;
      let maxBidWall: { p: number; usd: number } | null = null;
      let maxAskWall: { p: number; usd: number } | null = null;

      for (let i = 0; i < bidsRaw.length; i++) {
        const p = Number(bidsRaw[i][0]);
        const q = Number(bidsRaw[i][1]);
        if (!(p > 0) || !(q > 0)) continue;
        if (bestBid === 0) bestBid = p;
        const usd = p * q;
        bidUsd += usd;
        bidQty += q;
        if (!maxBidWall || usd > maxBidWall.usd) maxBidWall = { p, usd };
      }

      for (let i = 0; i < asksRaw.length; i++) {
        const p = Number(asksRaw[i][0]);
        const q = Number(asksRaw[i][1]);
        if (!(p > 0) || !(q > 0)) continue;
        if (bestAsk === 0) bestAsk = p;
        const usd = p * q;
        askUsd += usd;
        askQty += q;
        if (!maxAskWall || usd > maxAskWall.usd) maxAskWall = { p, usd };
      }

      if (!(bestBid > 0) || !(bestAsk > 0)) return null;
      const mid = (bestBid + bestAsk) / 2;
      const spreadBps = ((bestAsk - bestBid) / mid) * 10000;
      const totalUsd = bidUsd + askUsd;
      const imbalance = totalUsd > 0 ? ((bidUsd - askUsd) / totalUsd) * 100 : 0;

      return {
        t: ts,
        imbalance,
        bidUsd,
        askUsd,
        bidQty,
        askQty,
        mid,
        spreadBps,
        bestBid,
        bestAsk,
        maxBidWall,
        maxAskWall,
      };
    };

    const pushDepthPoint = (pt: DepthPoint) => {
      latestDepthRef.current = pt;
      setLatestDepth(pt);
      const now = pt.t;
      if (now - lastDepthSampleAtRef.current >= 900 || depthHistRef.current.length === 0) {
        lastDepthSampleAtRef.current = now;
        const cutoff = now - 920 * 1000;
        const next = [...depthHistRef.current.filter((x) => x.t >= cutoff), pt].slice(-920);
        depthHistRef.current = next;
        setDepthHistory(next);
      }
    };

    const connectWs = () => {
      if (!alive) return;
      const cfg = MK[activeMkt];
      const host = cfg.ws[wsHostIdx % cfg.ws.length];
      const sLower = cleanSym.toLowerCase();
      const url = `${host}/stream?streams=${sLower}@depth20@100ms/${sLower}@aggTrade`;

      try {
        ws = new WebSocket(url);
      } catch {
        setStreamStatus('WS error · retrying…');
        reconTimer = setTimeout(() => {
          wsHostIdx++;
          connectWs();
        }, 2500);
        return;
      }

      ws.onopen = () => {
        if (!alive) return;
        setStreamStatus(
          `LIVE · Binance ${activeMkt === 'fut' ? 'USD-M Futures' : 'Spot'} (@depth20 + @aggTrade)`
        );
      };

      ws.onmessage = (ev) => {
        if (!alive) return;
        let msg: { stream?: string; data?: Record<string, unknown> };
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        const stream = msg.stream || '';
        const d = msg.data || (msg as unknown as Record<string, unknown>);
        if (!d) return;

        if (stream.includes('depth20') || (Array.isArray(d.bids) && Array.isArray(d.asks)) || (Array.isArray(d.b) && Array.isArray(d.a))) {
          const bidsRaw = ((d.bids || d.b) as [string, string][]) || [];
          const asksRaw = ((d.asks || d.a) as [string, string][]) || [];
          const pt = parseDepthSnapshot(bidsRaw, asksRaw, Number(d.E) || Date.now());
          if (pt) pushDepthPoint(pt);
        } else if (d.e === 'aggTrade' || stream.includes('aggTrade')) {
          const p = Number(d.p);
          const q = Number(d.q);
          if (!(p > 0) || !(q > 0)) return;
          const t = Number(d.T || d.E || Date.now());
          const exLabel = activeMkt === 'fut' ? 'Binance Fut' : 'Binance Spot';
          addTrades([
            {
              id: `bn-${activeMkt}-${d.a}`,
              ex: exLabel,
              t,
              p,
              q,
              usd: p * q,
              buy: !d.m,
            },
          ]);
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
        if (!alive) return;
        setStreamStatus('Reconnecting stream…');
        reconTimer = setTimeout(() => {
          wsHostIdx++;
          connectWs();
        }, 2500);
      };
    };

    const bootstrap = async () => {
      setStreamStatus(`Initializing ${cleanSym} flow streams…`);
      // Try preferred market first; auto-fallback to futures for futures-only symbols (e.g., XAUTUSDT)
      let picked: 'spot' | 'fut' = market;
      let aggRows: { a: number; p: string; q: string; T: number; m: boolean }[] | null = null;
      let depthSnap: { bids: [string, string][]; asks: [string, string][] } | null = null;

      for (const candidate of [market, market === 'spot' ? 'fut' : 'spot'] as const) {
        try {
          const [agg, dep] = await Promise.all([
            binanceRest<{ a: number; p: string; q: string; T: number; m: boolean }[]>(
              candidate,
              `/aggTrades?symbol=${cleanSym}&limit=1000`
            ),
            binanceRest<{ bids: [string, string][]; asks: [string, string][] }>(
              candidate,
              `/depth?symbol=${cleanSym}&limit=20`
            ),
          ]);
          if (Array.isArray(agg) && agg.length) {
            picked = candidate;
            aggRows = agg;
            depthSnap = dep;
            break;
          }
        } catch {
          // try alternate market
        }
      }

      if (!alive) return;
      activeMkt = picked;
      setResolvedMkt(picked);

      if (depthSnap) {
        const pt = parseDepthSnapshot(depthSnap.bids || [], depthSnap.asks || [], Date.now());
        if (pt) pushDepthPoint(pt);
      }

      if (aggRows) {
        const exLabel = picked === 'fut' ? 'Binance Fut' : 'Binance Spot';
        addTrades(
          aggRows.map((r) => {
            const p = Number(r.p);
            const q = Number(r.q);
            return {
              id: `bn-${picked}-${r.a}`,
              ex: exLabel,
              t: Number(r.T),
              p,
              q,
              usd: p * q,
              buy: !r.m,
            };
          })
        );
        flushTradesState();
      }

      connectWs();
    };

    // Supplement selected symbol rolling whale history with multi-exchange whales matching this base coin
    const fetchSymbolCrossExchangeWhales = async (force = false) => {
      if (!force && typeof document !== 'undefined' && document.hidden) return;
      try {
        const j = await cachedFetchJson<{
          whales?: { ex: string; pair: string; id: string | number; t: number; p: number; q: number; buy: boolean }[];
        }>(`/api/crypto-whales?minUsd=10000&pair=${encodeURIComponent(baseAsset)}`, {
          ttlMs: 12_000,
          force,
        });
        if (!alive || !Array.isArray(j.whales)) return;
        const matched = j.whales
          .filter((w) => String(w.pair).toUpperCase() === baseAsset)
          .map((w) => ({
            id: `xw-${w.ex}-${w.id}`,
            ex: w.ex,
            t: Number(w.t),
            p: Number(w.p),
            q: Number(w.q),
            usd: Number(w.p) * Number(w.q),
            buy: Boolean(w.buy),
          }));
        if (matched.length) {
          addTrades(matched);
          flushTradesState();
        }
      } catch {
        // Binance aggTrades remains primary real-time source
      }
    };

    bootstrap();
    fetchSymbolCrossExchangeWhales(true);
    flushTimer = setInterval(() => {
      if (!document.hidden) flushTradesState();
    }, 350);
    multiWhaleTimer = setInterval(() => {
      if (!document.hidden) void fetchSymbolCrossExchangeWhales(false);
    }, 15000);
    const onVis = () => {
      if (!document.hidden) {
        flushTradesState();
        void fetchSymbolCrossExchangeWhales(false);
      }
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVis);
      if (reconTimer) clearTimeout(reconTimer);
      if (flushTimer) clearInterval(flushTimer);
      if (multiWhaleTimer) clearInterval(multiWhaleTimer);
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
  }, [sym, src, market, active, anyVisible]);

  /* ==================== 1. LIVE ORDER BOOK IMBALANCE DATA & CANVAS ==================== */
  const obSeries = useMemo(() => {
    const cut = nowTick - obWindowSec * 1000;
    return depthHistory
      .filter((pt) => pt.t >= cut)
      .map((pt) => {
        const imb =
          obMetricMode === 'usd'
            ? pt.imbalance
            : pt.bidQty + pt.askQty > 0
              ? ((pt.bidQty - pt.askQty) / (pt.bidQty + pt.askQty)) * 100
              : 0;
        return { ...pt, activeImb: imb };
      });
  }, [depthHistory, obWindowSec, obMetricMode, nowTick]);

  const currentObImb = useMemo(() => {
    if (!latestDepth) return null;
    const imb =
      obMetricMode === 'usd'
        ? latestDepth.imbalance
        : latestDepth.bidQty + latestDepth.askQty > 0
          ? ((latestDepth.bidQty - latestDepth.askQty) / (latestDepth.bidQty + latestDepth.askQty)) * 100
          : 0;
    const ratio = latestDepth.askUsd > 0 ? latestDepth.bidUsd / latestDepth.askUsd : 0;
    const regime =
      imb >= 20
        ? 'Strong Bid Support'
        : imb >= 6
          ? 'Bid-Heavy'
          : imb <= -20
            ? 'Heavy Ask Supply'
            : imb <= -6
              ? 'Ask-Heavy'
              : 'Balanced Book';
    return { ...latestDepth, imb, ratio, regime };
  }, [latestDepth, obMetricMode]);

  useEffect(() => {
    const cv = obCanvasRef.current;
    if (!cv || !cv.parentElement || !showImbalance) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.floor(host.clientWidth);
      const H = Math.floor(host.clientHeight || 205);
      if (W <= 0 || H <= 0) return;
      const targetW = Math.round(W * dpr);
      const targetH = Math.round(H * dpr);
      if (cv.width !== targetW) cv.width = targetW;
      if (cv.height !== targetH) cv.height = targetH;
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const C = getFlowColors();
      const pad = { l: 44, r: 54, t: 16, b: 22 };
      const pw = Math.max(40, W - pad.l - pad.r);
      const ph = Math.max(40, H - pad.t - pad.b);

      if (obSeries.length < 2) {
        g.fillStyle = C.mute;
        g.font = '11px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('Sampling live depth imbalance (1s intervals)…', W / 2, H / 2);
        return;
      }

      const maxAbs = Math.max(20, ...obSeries.map((p) => Math.abs(p.activeImb) * 1.15));
      const yMax = Math.min(100, Math.ceil(maxAbs / 5) * 5);
      const yMin = -yMax;
      const zeroY = pad.t + ph * (yMax / (yMax - yMin));
      const xOf = (idx: number) => pad.l + (idx / Math.max(1, obSeries.length - 1)) * pw;
      const yOf = (val: number) => pad.t + ((yMax - val) / (yMax - yMin)) * ph;

      // Grid lines
      g.font = '10px "JetBrains Mono", monospace';
      g.textBaseline = 'middle';
      for (const tickVal of [yMax, yMax / 2, 0, -yMax / 2, -yMax]) {
        const y = Math.round(yOf(tickVal)) + 0.5;
        g.strokeStyle = tickVal === 0 ? C.mute : C.line;
        g.globalAlpha = tickVal === 0 ? 0.55 : 0.4;
        g.setLineDash(tickVal === 0 ? [4, 3] : []);
        g.beginPath();
        g.moveTo(pad.l, y);
        g.lineTo(pad.l + pw, y);
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;
        g.fillStyle = tickVal > 0 ? C.up : tickVal < 0 ? C.down : C.mute;
        g.textAlign = 'right';
        g.fillText(`${tickVal > 0 ? '+' : ''}${Math.round(tickVal)}%`, pad.l - 6, y);
      }

      // Split positive & negative filled area around 0% baseline
      g.save();
      g.beginPath();
      g.rect(pad.l, pad.t, pw, Math.max(0, zeroY - pad.t));
      g.clip();
      g.beginPath();
      g.moveTo(xOf(0), zeroY);
      obSeries.forEach((pt, i) => g.lineTo(xOf(i), yOf(pt.activeImb)));
      g.lineTo(xOf(obSeries.length - 1), zeroY);
      g.closePath();
      g.fillStyle = 'rgba(16, 185, 129, 0.24)';
      g.fill();
      g.restore();

      g.save();
      g.beginPath();
      g.rect(pad.l, zeroY, pw, Math.max(0, pad.t + ph - zeroY));
      g.clip();
      g.beginPath();
      g.moveTo(xOf(0), zeroY);
      obSeries.forEach((pt, i) => g.lineTo(xOf(i), yOf(pt.activeImb)));
      g.lineTo(xOf(obSeries.length - 1), zeroY);
      g.closePath();
      g.fillStyle = 'rgba(244, 63, 94, 0.24)';
      g.fill();
      g.restore();

      // Imbalance line segments colored by sign
      g.lineWidth = 2;
      for (let i = 1; i < obSeries.length; i++) {
        const a = obSeries[i - 1];
        const b = obSeries[i];
        const avg = (a.activeImb + b.activeImb) / 2;
        g.strokeStyle = avg >= 0 ? C.up : C.down;
        g.beginPath();
        g.moveTo(xOf(i - 1), yOf(a.activeImb));
        g.lineTo(xOf(i), yOf(b.activeImb));
        g.stroke();
      }

      // Mid-price overlay (right Y axis)
      const mids = obSeries.map((p) => p.mid);
      const minMid = Math.min(...mids);
      const maxMid = Math.max(...mids);
      const midSpan = Math.max(1e-9, maxMid - minMid);
      const yMidOf = (m: number) =>
        maxMid === minMid ? pad.t + ph / 2 : pad.t + ph - ((m - minMid) / midSpan) * ph;

      g.strokeStyle = C.acc2;
      g.lineWidth = 1.4;
      g.setLineDash([4, 3]);
      g.beginPath();
      obSeries.forEach((pt, i) => {
        const x = xOf(i);
        const y = yMidOf(pt.mid);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.stroke();
      g.setLineDash([]);

      // Right axis labels (Mid Price)
      g.fillStyle = C.acc2;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(tickFmt(maxMid), pad.l + pw + 5, pad.t + 4);
      g.fillText(tickFmt(minMid), pad.l + pw + 5, pad.t + ph - 4);

      // X-axis time ticks
      g.fillStyle = C.mute;
      g.textBaseline = 'top';
      const tickCount = Math.min(5, obSeries.length);
      for (let k = 0; k < tickCount; k++) {
        const idx = Math.round((k / Math.max(1, tickCount - 1)) * (obSeries.length - 1));
        const x = xOf(idx);
        g.textAlign = k === 0 ? 'left' : k === tickCount - 1 ? 'right' : 'center';
        const stamp = istStamp(obSeries[idx].t).slice(-8);
        g.fillText(stamp, x, pad.t + ph + 5);
      }

      // Hover crosshair
      if (obHoverIdx != null && obSeries[obHoverIdx]) {
        const pt = obSeries[obHoverIdx];
        const hx = xOf(obHoverIdx);
        const hy = yOf(pt.activeImb);
        g.strokeStyle = C.tx;
        g.globalAlpha = 0.35;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(hx, pad.t);
        g.lineTo(hx, pad.t + ph);
        g.stroke();
        g.globalAlpha = 1;

        g.fillStyle = pt.activeImb >= 0 ? C.up : C.down;
        g.beginPath();
        g.arc(hx, hy, 4, 0, Math.PI * 2);
        g.fill();
      }
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [obSeries, obHoverIdx, showImbalance, theme]);

  /* ==================== 2. RECENT TRADES FLOW ANALYSIS DATA & CANVAS ==================== */
  const tradeAnalysis = useMemo(() => {
    const cut = trWindowSec > 0 ? nowTick - trWindowSec * 1000 : 0;
    const filtered = trades
      .filter((t) => t.t >= cut && t.ex.startsWith('Binance'))
      .sort((a, b) => a.t - b.t); // chronological ascending for CVD

    let buyUsd = 0;
    let sellUsd = 0;
    let buyQty = 0;
    let sellQty = 0;
    let buyCount = 0;
    let sellCount = 0;
    let pqSum = 0;
    let qSum = 0;
    let maxBuy: AggTradeItem | null = null;
    let maxSell: AggTradeItem | null = null;

    const tiers = {
      retail: { label: 'Retail <$1k', count: 0, buyUsd: 0, sellUsd: 0 },
      mid: { label: 'Mid $1k–10k', count: 0, buyUsd: 0, sellUsd: 0 },
      large: { label: 'Large $10k–50k', count: 0, buyUsd: 0, sellUsd: 0 },
      whale: { label: 'Whale ≥$50k', count: 0, buyUsd: 0, sellUsd: 0 },
    };

    for (const tr of filtered) {
      pqSum += tr.p * tr.q;
      qSum += tr.q;
      if (tr.buy) {
        buyUsd += tr.usd;
        buyQty += tr.q;
        buyCount++;
        if (!maxBuy || tr.usd > maxBuy.usd) maxBuy = tr;
      } else {
        sellUsd += tr.usd;
        sellQty += tr.q;
        sellCount++;
        if (!maxSell || tr.usd > maxSell.usd) maxSell = tr;
      }

      const tier =
        tr.usd >= 50000
          ? tiers.whale
          : tr.usd >= 10000
            ? tiers.large
            : tr.usd >= 1000
              ? tiers.mid
              : tiers.retail;
      tier.count++;
      if (tr.buy) tier.buyUsd += tr.usd;
      else tier.sellUsd += tr.usd;
    }

    const totalUsd = buyUsd + sellUsd;
    const netDeltaUsd = buyUsd - sellUsd;
    const buyPct = totalUsd > 0 ? (buyUsd / totalUsd) * 100 : 50;
    const vwap = qSum > 0 ? pqSum / qSum : null;
    const firstPx = filtered[0]?.p ?? null;
    const lastPx = filtered[filtered.length - 1]?.p ?? null;
    const priceChangePct = firstPx && lastPx ? ((lastPx - firstPx) / firstPx) * 100 : 0;
    const spanSec =
      filtered.length > 1 ? Math.max(1, (filtered[filtered.length - 1].t - filtered[0].t) / 1000) : 1;
    const pace = filtered.length / spanSec;
    const avgUsd = filtered.length ? totalUsd / filtered.length : 0;

    // Interpret what is happening in recent trades
    let regimeTitle = 'Balanced Two-Way Flow';
    let regimeDetail = 'Buyer and seller market orders are trading near equilibrium.';
    let regimeDir: 'bull' | 'bear' | 'neut' = 'neut';

    if (filtered.length >= 10) {
      const smartNet = tiers.large.buyUsd + tiers.whale.buyUsd - (tiers.large.sellUsd + tiers.whale.sellUsd);
      const retailNet = tiers.retail.buyUsd - tiers.retail.sellUsd;

      if (buyPct >= 58 && priceChangePct >= 0.02) {
        regimeTitle = 'Aggressive Taker Buying';
        regimeDetail = `Market buyers control ${buyPct.toFixed(1)}% of volume (${usdCompact(netDeltaUsd)} net delta), lifting price ${priceChangePct >= 0 ? '+' : ''}${priceChangePct.toFixed(2)}%.`;
        regimeDir = 'bull';
      } else if (buyPct >= 57 && priceChangePct <= -0.02) {
        regimeTitle = 'Passive Ask Absorption';
        regimeDetail = `Taker buys dominate (${buyPct.toFixed(1)}%), yet price slipped ${priceChangePct.toFixed(2)}% — passive limit asks are absorbing buy pressure.`;
        regimeDir = 'bear';
      } else if (buyPct <= 42 && priceChangePct <= -0.02) {
        regimeTitle = 'Heavy Taker Selling';
        regimeDetail = `Market sellers represent ${(100 - buyPct).toFixed(1)}% of flow (${usdCompact(netDeltaUsd)} net delta), pushing price ${priceChangePct.toFixed(2)}%.`;
        regimeDir = 'bear';
      } else if (buyPct <= 43 && priceChangePct >= 0.02) {
        regimeTitle = 'Passive Bid Absorption';
        regimeDetail = `Heavy taker sells (${(100 - buyPct).toFixed(1)}%) failed to break price lower (+${priceChangePct.toFixed(2)}%) — strong limit bids absorbing supply.`;
        regimeDir = 'bull';
      } else if (smartNet > 25000 && retailNet < -5000) {
        regimeTitle = 'Smart Money Accumulation vs Retail Selling';
        regimeDetail = `Orders ≥$10k show +${usdCompact(smartNet)} net buying while small orders (<$1k) are net ${usdCompact(retailNet)}.`;
        regimeDir = 'bull';
      } else if (smartNet < -25000 && retailNet > 5000) {
        regimeTitle = 'Large Order Distribution into Retail Bids';
        regimeDetail = `Orders ≥$10k show ${usdCompact(smartNet)} net selling into +${usdCompact(retailNet)} retail buying.`;
        regimeDir = 'bear';
      } else {
        regimeTitle = buyPct > 53 ? 'Mild Buy Lean' : buyPct < 47 ? 'Mild Sell Lean' : 'Balanced Two-Way Flow';
        regimeDetail = `${filtered.length.toLocaleString()} fills over ${(spanSec / 60).toFixed(1)}m · Buy share ${buyPct.toFixed(1)}% · Avg ticket ${usdCompact(avgUsd)}.`;
        regimeDir = buyPct > 53 ? 'bull' : buyPct < 47 ? 'bear' : 'neut';
      }
    }

    // Build 28 chronological flow buckets for Buy/Sell Volume + CVD chart
    const bucketCount = 28;
    const tStart = filtered.length ? filtered[0].t : nowTick - 60000;
    const tEnd = Math.max(tStart + 1000, filtered.length ? filtered[filtered.length - 1].t : nowTick);
    const step = (tEnd - tStart) / bucketCount;
    const buckets = Array.from({ length: bucketCount }, (_, i) => ({
      t0: tStart + i * step,
      t1: tStart + (i + 1) * step,
      buyUsd: 0,
      sellUsd: 0,
      count: 0,
      cvd: 0,
    }));
    for (const tr of filtered) {
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((tr.t - tStart) / step)));
      buckets[idx].count++;
      if (tr.buy) buckets[idx].buyUsd += tr.usd;
      else buckets[idx].sellUsd += tr.usd;
    }
    let runningCvd = 0;
    for (const b of buckets) {
      runningCvd += b.buyUsd - b.sellUsd;
      b.cvd = runningCvd;
    }

    const tapeRows = [...filtered]
      .filter((t) => t.usd >= trMinFilter)
      .reverse()
      .slice(0, 120);

    return {
      totalCount: filtered.length,
      buyUsd,
      sellUsd,
      buyQty,
      sellQty,
      buyCount,
      sellCount,
      totalUsd,
      netDeltaUsd,
      buyPct,
      vwap,
      lastPx,
      priceChangePct,
      pace,
      avgUsd,
      maxBuy,
      maxSell,
      tiers: [tiers.whale, tiers.large, tiers.mid, tiers.retail],
      regimeTitle,
      regimeDetail,
      regimeDir,
      buckets,
      tapeRows,
    };
  }, [trades, trWindowSec, trMinFilter, nowTick]);

  useEffect(() => {
    const cv = trCanvasRef.current;
    if (!cv || !cv.parentElement || !showTradesAnalysis) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.floor(host.clientWidth);
      const H = Math.floor(host.clientHeight || 195);
      if (W <= 0 || H <= 0) return;
      const targetW = Math.round(W * dpr);
      const targetH = Math.round(H * dpr);
      if (cv.width !== targetW) cv.width = targetW;
      if (cv.height !== targetH) cv.height = targetH;
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const C = getFlowColors();
      const pad = { l: 48, r: 52, t: 16, b: 22 };
      const pw = Math.max(40, W - pad.l - pad.r);
      const ph = Math.max(40, H - pad.t - pad.b);

      if (tradeAnalysis.totalCount < 2) {
        g.fillStyle = C.mute;
        g.font = '11px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('Collecting recent trades…', W / 2, H / 2);
        return;
      }

      const { buckets } = tradeAnalysis;
      const maxBar = Math.max(100, ...buckets.map((b) => Math.max(b.buyUsd, b.sellUsd)));
      const midY = pad.t + ph * 0.5;
      const halfH = ph * 0.46;

      // Baseline + axis labels
      g.strokeStyle = C.mute;
      g.globalAlpha = 0.4;
      g.beginPath();
      g.moveTo(pad.l, midY);
      g.lineTo(pad.l + pw, midY);
      g.stroke();
      g.globalAlpha = 1;

      g.font = '10px "JetBrains Mono", monospace';
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      g.fillStyle = C.up;
      g.fillText(`+${usdCompact(maxBar)}`, pad.l - 5, pad.t + 6);
      g.fillStyle = C.down;
      g.fillText(`-${usdCompact(maxBar)}`, pad.l - 5, pad.t + ph - 6);

      const slot = pw / buckets.length;
      const bw = Math.max(3, slot * 0.68);
      buckets.forEach((b, i) => {
        const cx = pad.l + i * slot + slot / 2;
        const bh = (b.buyUsd / maxBar) * halfH;
        const sh = (b.sellUsd / maxBar) * halfH;
        if (bh > 0.5) {
          g.fillStyle = i === trHoverIdx ? C.up : 'rgba(16, 185, 129, 0.78)';
          g.fillRect(cx - bw / 2, midY - bh, bw, bh);
        }
        if (sh > 0.5) {
          g.fillStyle = i === trHoverIdx ? C.down : 'rgba(244, 63, 94, 0.78)';
          g.fillRect(cx - bw / 2, midY, bw, sh);
        }
      });

      // Cumulative Volume Delta (CVD) curve
      const maxCvd = Math.max(100, ...buckets.map((b) => Math.abs(b.cvd)));
      const yCvd = (v: number) => midY - (v / maxCvd) * halfH;
      g.strokeStyle = C.acc;
      g.lineWidth = 2;
      g.beginPath();
      buckets.forEach((b, i) => {
        const cx = pad.l + i * slot + slot / 2;
        const cy = yCvd(b.cvd);
        if (i === 0) g.moveTo(cx, cy);
        else g.lineTo(cx, cy);
      });
      g.stroke();

      // Right axis CVD max label
      g.fillStyle = C.acc;
      g.textAlign = 'left';
      g.fillText(`CVD`, pad.l + pw + 5, pad.t + 6);
      const lastCvd = buckets[buckets.length - 1]?.cvd ?? 0;
      g.fillText(
        `${lastCvd >= 0 ? '+' : '-'}${usdCompact(Math.abs(lastCvd))}`,
        pad.l + pw + 5,
        Math.min(pad.t + ph - 6, Math.max(pad.t + 18, yCvd(lastCvd)))
      );

      // X-axis stamps
      g.fillStyle = C.mute;
      g.textBaseline = 'top';
      for (const idx of [0, Math.floor(buckets.length / 2), buckets.length - 1]) {
        const b = buckets[idx];
        if (!b) continue;
        const cx = pad.l + idx * slot + slot / 2;
        g.textAlign = idx === 0 ? 'left' : idx === buckets.length - 1 ? 'right' : 'center';
        g.fillText(istStamp(b.t1).slice(-8), cx, pad.t + ph + 5);
      }

      if (trHoverIdx != null && buckets[trHoverIdx]) {
        const cx = pad.l + trHoverIdx * slot + slot / 2;
        g.strokeStyle = C.tx;
        g.globalAlpha = 0.3;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(cx, pad.t);
        g.lineTo(cx, pad.t + ph);
        g.stroke();
        g.globalAlpha = 1;
      }
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [tradeAnalysis, trHoverIdx, showTradesAnalysis, theme]);

  /* ==================== 3. SELECTED SYMBOL WHALE TRACKING IN ROLLING WINDOW ==================== */
  const whaleRolling = useMemo(() => {
    const winStart = nowTick - whWindowSec * 1000;
    const winEnd = nowTick;

    const windowTrades = trades
      .filter((tr) => tr.t >= winStart && tr.t <= winEnd)
      .sort((a, b) => a.t - b.t);

    // Downsample all captured window trades cleanly for a continuous Price vs Time curve
    const maxPts = 180;
    const pricePath: { t: number; p: number }[] = [];
    if (windowTrades.length <= maxPts) {
      for (const tr of windowTrades) pricePath.push({ t: tr.t, p: tr.p });
    } else {
      const stepIdx = windowTrades.length / maxPts;
      for (let i = 0; i < maxPts; i++) {
        const tr = windowTrades[Math.min(windowTrades.length - 1, Math.floor(i * stepIdx))];
        pricePath.push({ t: tr.t, p: tr.p });
      }
      const last = windowTrades[windowTrades.length - 1];
      pricePath.push({ t: last.t, p: last.p });
    }

    const prints = windowTrades.filter((tr) => {
      if (tr.usd < whMinUsd) return false;
      if (whVenueFilter === 'binance' && !tr.ex.startsWith('Binance')) return false;
      return true;
    });

    let buyUsd = 0;
    let sellUsd = 0;
    let buyCount = 0;
    let sellCount = 0;
    let largest: AggTradeItem | null = null;
    for (const p of prints) {
      if (p.buy) {
        buyUsd += p.usd;
        buyCount++;
      } else {
        sellUsd += p.usd;
        sellCount++;
      }
      if (!largest || p.usd > largest.usd) largest = p;
    }

    const bucketCount = 30;
    const step = (winEnd - winStart) / bucketCount;
    const buckets = Array.from({ length: bucketCount }, (_, i) => ({
      t0: winStart + i * step,
      t1: winStart + (i + 1) * step,
      buyUsd: 0,
      sellUsd: 0,
      cumNet: 0,
      prints: [] as AggTradeItem[],
    }));

    for (const tr of prints) {
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((tr.t - winStart) / step)));
      buckets[idx].prints.push(tr);
      if (tr.buy) buckets[idx].buyUsd += tr.usd;
      else buckets[idx].sellUsd += tr.usd;
    }

    let running = 0;
    for (const b of buckets) {
      running += b.buyUsd - b.sellUsd;
      b.cumNet = running;
    }

    const netUsd = buyUsd - sellUsd;
    const totalUsd = buyUsd + sellUsd;
    const bias =
      prints.length === 0
        ? 'No Whales in Window'
        : netUsd > totalUsd * 0.15
          ? 'Whale Accumulation'
          : netUsd < -totalUsd * 0.15
            ? 'Whale Distribution'
            : 'Balanced Whale Flow';

    return {
      winStart,
      winEnd,
      pricePath,
      prints,
      recentPrints: [...prints].reverse(),
      buyUsd,
      sellUsd,
      buyCount,
      sellCount,
      netUsd,
      totalUsd,
      largest,
      bias,
      buckets,
    };
  }, [trades, whWindowSec, whMinUsd, whVenueFilter, nowTick]);

  // Share active symbol rolling whale prints upward so main Price vs Time candlestick chart can label them too
  useEffect(() => {
    if (!onWhalePrintsChange) return;
    if (!active || src !== 'bn' || !showWhaleRolling) {
      onWhalePrintsChange([]);
      return;
    }
    onWhalePrintsChange(whaleRolling.prints);
  }, [active, src, showWhaleRolling, whaleRolling.prints, onWhalePrintsChange]);

  // Reusable renderer for Panel 3A (Price vs Time with Qty xx.yy labels) & Panel 3B (USD Value vs Time)
  const renderWhaleCanvas = (
    cv: HTMLCanvasElement,
    mode: 'price' | 'usd',
    hoverIdx: number | null
  ) => {
    const host = cv.parentElement;
    if (!host) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.floor(host.clientWidth);
    const H = Math.floor(host.clientHeight || 250);
    if (W <= 0 || H <= 0) return;
    const targetW = Math.round(W * dpr);
    const targetH = Math.round(H * dpr);
    if (cv.width !== targetW) cv.width = targetW;
    if (cv.height !== targetH) cv.height = targetH;
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    const C = getFlowColors();
    const pad = { l: 64, r: 58, t: 18, b: 22 };
    const pw = Math.max(60, W - pad.l - pad.r);
    const ph = Math.max(60, H - pad.t - pad.b);

    const { winStart, winEnd, pricePath, prints, buckets } = whaleRolling;
    const span = Math.max(1000, winEnd - winStart);
    const xAtTime = (t: number) => pad.l + ((t - winStart) / span) * pw;

    const splitGap = 12;
    const topH = Math.round(ph * 0.64);
    const topBottom = pad.t + topH;
    const botTop = topBottom + splitGap;
    const botH = Math.max(30, pad.t + ph - botTop);
    const botMid = botTop + botH / 2;

    // Lower pane: Bucketed Buy/Sell Bars
    const maxBucket = Math.max(whMinUsd, ...buckets.map((b) => Math.max(b.buyUsd, b.sellUsd)));
    g.strokeStyle = C.line;
    g.globalAlpha = 0.5;
    g.beginPath();
    g.moveTo(pad.l, topBottom);
    g.lineTo(pad.l + pw, topBottom);
    g.moveTo(pad.l, botMid);
    g.lineTo(pad.l + pw, botMid);
    g.stroke();
    g.globalAlpha = 1;

    const slot = pw / buckets.length;
    const bw = Math.max(3, slot * 0.68);
    buckets.forEach((b, i) => {
      const cx = pad.l + i * slot + slot / 2;
      const bh = (b.buyUsd / maxBucket) * (botH * 0.45);
      const sh = (b.sellUsd / maxBucket) * (botH * 0.45);
      if (bh > 0.5) {
        g.fillStyle = i === hoverIdx ? C.up : 'rgba(16, 185, 129, 0.8)';
        g.fillRect(cx - bw / 2, botMid - bh, bw, bh);
      }
      if (sh > 0.5) {
        g.fillStyle = i === hoverIdx ? C.down : 'rgba(244, 63, 94, 0.8)';
        g.fillRect(cx - bw / 2, botMid, bw, sh);
      }
    });

    g.font = '10px "JetBrains Mono", monospace';
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    g.fillStyle = C.mute;
    g.fillText('Flow', pad.l - 6, botMid);

    // Top pane: Cumulative Net Whale Flow curve (zero-centered, right axis)
    const maxCumAbs = Math.max(whMinUsd, ...buckets.map((b) => Math.abs(b.cumNet)));
    const yNet = (v: number) => pad.t + topH / 2 - (v / maxCumAbs) * (topH * 0.42);

    g.strokeStyle = C.mute;
    g.globalAlpha = 0.24;
    g.setLineDash([4, 3]);
    g.beginPath();
    g.moveTo(pad.l, pad.t + topH / 2);
    g.lineTo(pad.l + pw, pad.t + topH / 2);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;

    g.strokeStyle = C.acc;
    g.lineWidth = 1.6;
    g.setLineDash(mode === 'price' ? [4, 3] : []);
    g.beginPath();
    buckets.forEach((b, i) => {
      const cx = pad.l + i * slot + slot / 2;
      const cy = yNet(b.cumNet);
      if (i === 0) g.moveTo(cx, cy);
      else g.lineTo(cx, cy);
    });
    g.stroke();
    g.setLineDash([]);

    // Right axis labels for Cumulative Net Whale Flow
    g.fillStyle = C.acc;
    g.textAlign = 'left';
    g.fillText(`+${usdCompact(maxCumAbs)}`, pad.l + pw + 5, pad.t + 8);
    g.fillText(`Net $0`, pad.l + pw + 5, pad.t + topH / 2);
    g.fillText(`-${usdCompact(maxCumAbs)}`, pad.l + pw + 5, topBottom - 6);

    let yForPrint: (p: AggTradeItem) => number;
    if (mode === 'price') {
      const allPx = [...pricePath.map((x) => x.p), ...prints.map((x) => x.p)].filter(
        (v) => Number.isFinite(v) && v > 0
      );
      const rawMin = allPx.length ? Math.min(...allPx) : 0;
      const rawMax = allPx.length ? Math.max(...allPx) : 1;
      const padPx = Math.max(rawMax * 0.0004, (rawMax - rawMin) * 0.14);
      const loPx = rawMin - padPx;
      const hiPx = rawMax + padPx;
      const pxSpan = Math.max(1e-9, hiPx - loPx);
      const yPx = (price: number) => topBottom - 6 - ((price - loPx) / pxSpan) * (topH - 12);

      g.fillStyle = C.acc2;
      g.textAlign = 'right';
      g.fillText(tickFmt(hiPx), pad.l - 6, pad.t + 8);
      g.fillText(tickFmt((hiPx + loPx) / 2), pad.l - 6, pad.t + topH / 2);
      g.fillText(tickFmt(loPx), pad.l - 6, topBottom - 8);

      if (pricePath.length >= 2) {
        g.strokeStyle = C.acc2;
        g.lineWidth = 1.8;
        g.beginPath();
        pricePath.forEach((pt, idx) => {
          const x = xAtTime(pt.t);
          const y = yPx(pt.p);
          if (idx === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        });
        g.stroke();
      }
      yForPrint = (p) => yPx(p.p);
    } else {
      const maxPrintUsd = Math.max(whMinUsd * 2, ...prints.map((p) => p.usd));
      const yUsd = (usd: number) => {
        const ratio = Math.min(1, Math.max(0, (usd - whMinUsd) / Math.max(1, maxPrintUsd - whMinUsd)));
        return topBottom - 8 - ratio * (topH - 18);
      };
      g.fillStyle = C.mute;
      g.textAlign = 'right';
      g.fillText(usdCompact(maxPrintUsd), pad.l - 6, pad.t + 8);
      g.fillText(usdCompact((maxPrintUsd + whMinUsd) / 2), pad.l - 6, pad.t + topH / 2);
      g.fillText(usdCompact(whMinUsd), pad.l - 6, topBottom - 8);
      yForPrint = (p) => yUsd(p.usd);
    }

    // Whale execution bubbles
    for (const p of prints) {
      const px = xAtTime(p.t);
      const py = yForPrint(p);
      const r = Math.min(9.5, Math.max(3.5, 3 + Math.sqrt(p.usd / whMinUsd) * 2.0));
      g.fillStyle = p.buy ? 'rgba(16, 185, 129, 0.36)' : 'rgba(244, 63, 94, 0.36)';
      g.strokeStyle = p.buy ? C.up : C.down;
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(px, py, r, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }

    // Collision-free direct labels:
    // - Price vs Time -> Qty (xx.yy)
    // - USD Value vs Time -> USD value ($...)
    const sortedForLabels = [...prints].sort((a, b) => b.usd - a.usd);
    const placedLabels: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const boxH = 15;
    g.font = '600 9.5px "JetBrains Mono", monospace';

    for (const p of sortedForLabels) {
      if (placedLabels.length >= 22) break;
      const px = xAtTime(p.t);
      const py = yForPrint(p);
      const r = Math.min(9.5, Math.max(3.5, 3 + Math.sqrt(p.usd / whMinUsd) * 2.0));
      const label =
        mode === 'price'
          ? `${p.buy ? 'B' : 'S'} ${p.q.toFixed(2)}`
          : `${p.buy ? 'B' : 'S'} ${usdCompact(p.usd)}`;
      const tw = g.measureText(label).width;
      const boxW = Math.ceil(tw + 9);
      const boxLeft = Math.max(pad.l + 2, Math.min(pad.l + pw - boxW - 2, px - boxW / 2));

      const prefBelow = p.buy;
      const offsets = [
        prefBelow ? r + 5 : -(r + 5 + boxH),
        prefBelow ? -(r + 5 + boxH) : r + 5,
        prefBelow ? r + 22 : -(r + 22 + boxH),
        prefBelow ? -(r + 22 + boxH) : r + 22,
      ];

      let chosenY0: number | null = null;
      for (const dy of offsets) {
        const y0 = py + dy;
        if (y0 < pad.t + 1 || y0 + boxH > topBottom - 1) continue;
        const x0 = boxLeft;
        const x1 = boxLeft + boxW;
        const y1 = y0 + boxH;
        const collides = placedLabels.some(
          (b) => !(x1 + 3 < b.x0 || x0 - 3 > b.x1 || y1 + 2 < b.y0 || y0 - 2 > b.y1)
        );
        if (!collides) {
          chosenY0 = y0;
          placedLabels.push({ x0, y0, x1, y1 });
          break;
        }
      }
      if (chosenY0 == null) continue;

      const col = p.buy ? C.up : C.down;
      const stemY0 = chosenY0 > py ? py + r : py - r;
      const stemY1 = chosenY0 > py ? chosenY0 : chosenY0 + boxH;

      g.strokeStyle = col;
      g.globalAlpha = 0.75;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(px, stemY0);
      g.lineTo(px, stemY1);
      g.stroke();
      g.globalAlpha = 1;

      g.beginPath();
      g.roundRect(boxLeft, chosenY0, boxW, boxH, 3);
      g.fillStyle = C.bg;
      g.globalAlpha = 0.92;
      g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = col;
      g.lineWidth = 1;
      g.stroke();

      g.fillStyle = col;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label, boxLeft + boxW / 2, chosenY0 + boxH / 2 + 0.5);
    }

    if (!prints.length) {
      g.fillStyle = C.mute;
      g.font = '11px "JetBrains Mono", monospace';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(
        `No ${sym} prints ≥ ${usdCompact(whMinUsd)} in last ${whWindowSec >= 3600 ? '1h' : `${whWindowSec / 60}m`} — lower threshold or widen window`,
        pad.l + pw / 2,
        pad.t + topH / 2
      );
    }

    // X-axis rolling timestamps
    g.fillStyle = C.mute;
    g.textBaseline = 'top';
    for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
      const tx = pad.l + frac * pw;
      const ts = winStart + frac * span;
      g.textAlign = frac === 0 ? 'left' : frac === 1 ? 'right' : 'center';
      g.fillText(istStamp(ts).slice(-8), tx, pad.t + ph + 5);
    }

    if (hoverIdx != null && buckets[hoverIdx]) {
      const cx = pad.l + hoverIdx * slot + slot / 2;
      g.strokeStyle = C.tx;
      g.globalAlpha = 0.3;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(cx, pad.t);
      g.lineTo(cx, pad.t + ph);
      g.stroke();
      g.globalAlpha = 1;
    }
  };

  useEffect(() => {
    const cv = whCanvasRef.current;
    if (!cv || !cv.parentElement || !showWhaleRolling) return;
    const render = () => renderWhaleCanvas(cv, 'price', whHoverBucketIdx);
    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [whaleRolling, whHoverBucketIdx, whMinUsd, whWindowSec, sym, showWhaleRolling, theme]);

  useEffect(() => {
    const cv = whUsdCanvasRef.current;
    if (!cv || !cv.parentElement || !showWhaleRolling) return;
    const render = () => renderWhaleCanvas(cv, 'usd', whUsdHoverBucketIdx);
    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [whaleRolling, whUsdHoverBucketIdx, whMinUsd, whWindowSec, sym, showWhaleRolling, theme]);

  if (!anyVisible) return null;

  if (src !== 'bn') {
    return (
      <section className="td-card p-4 text-xs text-slate-500 dark:text-slate-400">
        Live order book imbalance, recent trades flow analysis, and rolling whale tracking are available for Binance crypto pairs.
      </section>
    );
  }

  const obHovered = obHoverIdx != null ? obSeries[obHoverIdx] : null;
  const trHovered = trHoverIdx != null ? tradeAnalysis.buckets[trHoverIdx] : null;
  const whHovered = whHoverBucketIdx != null ? whaleRolling.buckets[whHoverBucketIdx] : null;
  const whUsdHovered =
    whUsdHoverBucketIdx != null ? whaleRolling.buckets[whUsdHoverBucketIdx] : null;

  const bidSharePct =
    currentObImb && currentObImb.bidUsd + currentObImb.askUsd > 0
      ? (currentObImb.bidUsd / (currentObImb.bidUsd + currentObImb.askUsd)) * 100
      : 50;

  return (
    <div className="space-y-4">
      {/* Row 1: Order Book Imbalance Chart + Recent Trades Analysis */}
      {(showImbalance || showTradesAnalysis) && (
        <div
          className={`grid grid-cols-1 ${
            showImbalance && showTradesAnalysis ? 'xl:grid-cols-12' : ''
          } gap-4`}
        >
          {/* PANEL 1: LIVE ORDER BOOK IMBALANCE CHART */}
          {showImbalance && (
            <section className={`${showTradesAnalysis ? 'xl:col-span-5' : ''} min-w-0 overflow-hidden td-card p-4 space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Live Order Book Imbalance ({sym})
                    </h3>
                  </div>
                  <p className="text-[11px] font-mono text-slate-400 truncate">
                    {streamStatus} · {resolvedMkt === 'fut' ? 'Futures' : 'Spot'} ±20 levels
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
                    {OB_WINDOWS.map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => setObWindowSec(w.id)}
                        className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                          obWindowSec === w.id
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {w.label}
                      </button>
                    ))}
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
                    {(['usd', 'qty'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setObMetricMode(m)}
                        className={`px-2 py-0.5 rounded font-mono uppercase cursor-pointer ${
                          obMetricMode === m
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 4-column unboxed tabular KPI strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div>
                  <div className="text-[11px] text-slate-400">Imbalance</div>
                  <div
                    className={`font-mono font-bold tabular-nums ${
                      (currentObImb?.imb ?? 0) > 5
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : (currentObImb?.imb ?? 0) < -5
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    {currentObImb
                      ? `${currentObImb.imb >= 0 ? '+' : ''}${currentObImb.imb.toFixed(1)}%`
                      : '—'}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {currentObImb?.regime || 'Sampling…'}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-400">Bid / Ask USD</div>
                  <div className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                    {currentObImb
                      ? `${usdCompact(currentObImb.bidUsd)} / ${usdCompact(currentObImb.askUsd)}`
                      : '—'}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 tabular-nums">
                    Ratio {currentObImb ? `${currentObImb.ratio.toFixed(2)}x` : '—'}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-400">Mid / Spread</div>
                  <div className="font-mono font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                    {currentObImb ? tickFmt(currentObImb.mid) : '—'}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 tabular-nums">
                    {currentObImb ? `${currentObImb.spreadBps.toFixed(2)} bps` : '—'}
                  </div>
                </div>

                <div className="sm:text-right">
                  <div className="text-[11px] text-slate-400">Top Book Walls</div>
                  <div className="font-mono text-[11px] tabular-nums text-emerald-600 dark:text-emerald-400">
                    B {currentObImb?.maxBidWall ? `${tickFmt(currentObImb.maxBidWall.p)} (${usdCompact(currentObImb.maxBidWall.usd)})` : '—'}
                  </div>
                  <div className="font-mono text-[11px] tabular-nums text-rose-600 dark:text-rose-400">
                    A {currentObImb?.maxAskWall ? `${tickFmt(currentObImb.maxAskWall.p)} (${usdCompact(currentObImb.maxAskWall.usd)})` : '—'}
                  </div>
                </div>
              </div>

              {/* Imbalance Canvas Chart + Mid Price overlay */}
              <div className="relative w-full h-[205px] overflow-hidden">
                <canvas
                  ref={obCanvasRef}
                  onMouseMove={(e) => {
                    if (!obSeries.length) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = e.clientX - rect.left - 44;
                    const pw = Math.max(40, rect.width - 44 - 54);
                    if (x < 0 || x > pw) {
                      setObHoverIdx(null);
                      return;
                    }
                    const idx = Math.round((x / pw) * (obSeries.length - 1));
                    setObHoverIdx(Math.min(obSeries.length - 1, Math.max(0, idx)));
                  }}
                  onMouseLeave={() => setObHoverIdx(null)}
                  className="block w-full h-full cursor-crosshair"
                />
                {obHovered && (
                  <div className="absolute top-1 left-12 pointer-events-none px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 shadow text-[11px] font-mono tabular-nums space-y-0.5">
                    <div className="text-slate-400">{istStamp(obHovered.t)}</div>
                    <div
                      className={
                        obHovered.activeImb >= 0
                          ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                          : 'text-rose-600 dark:text-rose-400 font-bold'
                      }
                    >
                      Imbalance {obHovered.activeImb >= 0 ? '+' : ''}
                      {obHovered.activeImb.toFixed(1)}% · Mid {tickFmt(obHovered.mid)}
                    </div>
                    <div className="text-slate-500">
                      Bid {usdCompact(obHovered.bidUsd)} · Ask {usdCompact(obHovered.askUsd)}
                    </div>
                  </div>
                )}
              </div>

              {/* Live Bid/Ask Ratio Meter */}
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] font-mono tabular-nums">
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    Bids {bidSharePct.toFixed(1)}%
                  </span>
                  <span className="text-slate-400">Live Imbalance % (solid) · Mid Price (dashed)</span>
                  <span className="text-rose-600 dark:text-rose-400 font-semibold">
                    Asks {(100 - bidSharePct).toFixed(1)}%
                  </span>
                </div>
                <div className="h-2 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800 flex">
                  <div
                    className="bg-emerald-500 transition-all duration-200"
                    style={{ width: `${bidSharePct.toFixed(1)}%` }}
                  />
                  <div
                    className="bg-rose-500 transition-all duration-200"
                    style={{ width: `${(100 - bidSharePct).toFixed(1)}%` }}
                  />
                </div>
              </div>
            </section>
          )}

          {/* PANEL 2: RECENT TRADES FLOW ANALYSIS + VISUAL TAPE */}
          {showTradesAnalysis && (
            <section className={`${showImbalance ? 'xl:col-span-7' : ''} min-w-0 overflow-hidden td-card p-4 space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Recent Trades Flow Analysis ({sym})
                    </h3>
                  </div>
                  <p className="text-[11px] font-mono text-slate-400">
                    {tradeAnalysis.totalCount.toLocaleString()} aggTrades · {tradeAnalysis.pace.toFixed(1)}/sec · Avg {usdCompact(tradeAnalysis.avgUsd)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
                    {TRADE_WINDOWS.map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => setTrWindowSec(w.id)}
                        className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                          trWindowSec === w.id
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {w.label}
                      </button>
                    ))}
                  </div>
                  <select
                    value={trMinFilter}
                    onChange={(e) => setTrMinFilter(Number(e.target.value))}
                    className="px-2 py-1 text-[11px] font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                    title="Filter recent trades tape minimum USD"
                  >
                    <option value={0}>Tape: All</option>
                    <option value={1000}>Tape ≥ $1k</option>
                    <option value={10000}>Tape ≥ $10k</option>
                    <option value={50000}>Tape ≥ $50k</option>
                  </select>
                </div>
              </div>

              {/* Dynamic Interpretation Summary ("What happens in recent trades") */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    {tradeAnalysis.regimeDir === 'bull' ? (
                      <ArrowUpRight className="w-4 h-4 text-emerald-500 shrink-0" />
                    ) : tradeAnalysis.regimeDir === 'bear' ? (
                      <ArrowDownRight className="w-4 h-4 text-rose-500 shrink-0" />
                    ) : null}
                    <span
                      className={
                        tradeAnalysis.regimeDir === 'bull'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : tradeAnalysis.regimeDir === 'bear'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-800 dark:text-slate-100'
                      }
                    >
                      {tradeAnalysis.regimeTitle}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug">
                    {tradeAnalysis.regimeDetail}
                  </p>
                </div>
                <div className="text-right font-mono text-xs tabular-nums shrink-0">
                  <div
                    className={`font-bold ${
                      tradeAnalysis.netDeltaUsd >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    Net Delta {tradeAnalysis.netDeltaUsd >= 0 ? '+' : '-'}
                    {usdCompact(Math.abs(tradeAnalysis.netDeltaUsd))}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    VWAP {tradeAnalysis.vwap ? tickFmt(tradeAnalysis.vwap) : '—'} ·{' '}
                    {tradeAnalysis.buyCount}B / {tradeAnalysis.sellCount}S
                  </div>
                </div>
              </div>

              {/* Buy vs Sell Volume + CVD Visual Chart */}
              <div className="relative w-full h-[195px] overflow-hidden">
                <canvas
                  ref={trCanvasRef}
                  onMouseMove={(e) => {
                    const count = tradeAnalysis.buckets.length;
                    if (!count) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = e.clientX - rect.left - 48;
                    const pw = Math.max(40, rect.width - 48 - 52);
                    if (x < 0 || x > pw) {
                      setTrHoverIdx(null);
                      return;
                    }
                    const idx = Math.min(count - 1, Math.max(0, Math.floor((x / pw) * count)));
                    setTrHoverIdx(idx);
                  }}
                  onMouseLeave={() => setTrHoverIdx(null)}
                  className="block w-full h-full cursor-crosshair"
                />
                {trHovered && (
                  <div className="absolute top-1 left-14 pointer-events-none px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 shadow text-[11px] font-mono tabular-nums space-y-0.5">
                    <div className="text-slate-400">
                      {istStamp(trHovered.t0).slice(-8)}–{istStamp(trHovered.t1).slice(-8)} · {trHovered.count} fills
                    </div>
                    <div className="text-emerald-600 dark:text-emerald-400">
                      Buy {usdCompact(trHovered.buyUsd)}
                    </div>
                    <div className="text-rose-600 dark:text-rose-400">
                      Sell {usdCompact(trHovered.sellUsd)}
                    </div>
                    <div className="text-amber-600 dark:text-amber-400">
                      CVD {trHovered.cvd >= 0 ? '+' : '-'}
                      {usdCompact(Math.abs(trHovered.cvd))}
                    </div>
                  </div>
                )}
              </div>

              {/* Cohort Size Breakdown + Compact Tape */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                {/* Cohort Pressure (Who is buying vs selling) */}
                <div className="lg:col-span-5 min-w-0 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Order Size Cohort Net Flow
                  </div>
                  <div className="space-y-1.5 text-xs font-mono tabular-nums">
                    {tradeAnalysis.tiers.map((tier) => {
                      const tot = tier.buyUsd + tier.sellUsd;
                      const net = tier.buyUsd - tier.sellUsd;
                      const bp = tot > 0 ? (tier.buyUsd / tot) * 100 : 50;
                      return (
                        <div key={tier.label} className="space-y-0.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-600 dark:text-slate-300">
                              {tier.label} <span className="text-slate-400">({tier.count})</span>
                            </span>
                            <span
                              className={
                                net >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                  : 'text-rose-600 dark:text-rose-400 font-semibold'
                              }
                            >
                              {net >= 0 ? '+' : '-'}
                              {usdCompact(Math.abs(net))}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800 flex">
                            <div className="bg-emerald-500" style={{ width: `${bp.toFixed(1)}%` }} />
                            <div className="bg-rose-500" style={{ width: `${(100 - bp).toFixed(1)}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Live AggTrade Tape (>= 10 visible rows on scroll) */}
                <div className="lg:col-span-7 min-w-0 h-[210px] overflow-y-auto rounded-lg border border-slate-200/70 dark:border-slate-800/80">
                  <table className="w-full table-fixed text-[11px] font-mono tabular-nums">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-1 px-2 text-left">Time</th>
                        <th className="py-1 px-2 text-right">Price</th>
                        <th className="py-1 px-2 text-right">USD</th>
                        <th className="py-1 px-2 text-center">Tier</th>
                        <th className="py-1 px-2 text-right">Side</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {tradeAnalysis.tapeRows.map((r) => {
                        const tier = sizeTier(r.usd);
                        return (
                          <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-1 px-2 text-slate-500 whitespace-nowrap">
                              {istStamp(r.t).slice(-8)}
                            </td>
                            <td className="py-1 px-2 text-right whitespace-nowrap">
                              {tickFmt(r.p)}
                            </td>
                            <td className="py-1 px-2 text-right font-semibold whitespace-nowrap">
                              {usdCompact(r.usd)}
                            </td>
                            <td className={`py-1 px-2 text-center whitespace-nowrap ${tier.cls}`}>
                              {tier.label}
                            </td>
                            <td
                              className={`py-1 px-2 text-right font-semibold whitespace-nowrap ${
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
                      {!tradeAnalysis.tapeRows.length && (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-slate-400">
                            Waiting for trades matching filter…
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {/* PANEL 3: SELECTED SYMBOL WHALE TRACKING IN ROLLING WINDOW CHART */}
      {showWhaleRolling && (
        <section className="td-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Waves className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Selected Symbol Whale Order Tracking · Rolling Window Chart ({sym})
                </h3>
              </div>
              <p className="text-[11px] font-mono text-slate-400">
                Tracks only {sym} large prints ≥ {usdCompact(whMinUsd)} across a sliding{' '}
                {whWindowSec >= 3600 ? '1h' : `${whWindowSec / 60}m`} window ·{' '}
                {whaleRolling.prints.length} whale prints captured
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Rolling window selector */}
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
                {WHALE_WINDOWS.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => setWhWindowSec(w.id)}
                    className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                      whWindowSec === w.id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>

              {/* Whale USD Threshold */}
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
                {WHALE_THRESHOLDS.map((th) => (
                  <button
                    key={th}
                    type="button"
                    onClick={() => setWhMinUsd(th)}
                    className={`px-2 py-0.5 rounded font-mono cursor-pointer ${
                      whMinUsd === th
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {usdCompact(th)}
                  </button>
                ))}
              </div>

              <select
                value={whVenueFilter}
                onChange={(e) => setWhVenueFilter(e.target.value as 'all' | 'binance')}
                className="px-2 py-1 text-[11px] font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              >
                <option value="all">All Venues ({sym.replace(/USDT$/, '')})</option>
                <option value="binance">Binance Only</option>
              </select>
            </div>
          </div>

          {/* Rolling Whale KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div>
              <div className="text-[11px] text-slate-400">Whale Buys</div>
              <div className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {usdCompact(whaleRolling.buyUsd)}
              </div>
              <div className="text-[10px] font-mono text-slate-500">
                {whaleRolling.buyCount} orders
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Whale Sells</div>
              <div className="font-mono font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {usdCompact(whaleRolling.sellUsd)}
              </div>
              <div className="text-[10px] font-mono text-slate-500">
                {whaleRolling.sellCount} orders
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Net Rolling Whale Flow</div>
              <div
                className={`font-mono font-bold tabular-nums ${
                  whaleRolling.netUsd > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : whaleRolling.netUsd < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                {whaleRolling.netUsd >= 0 ? '+' : '-'}
                {usdCompact(Math.abs(whaleRolling.netUsd))}
              </div>
              <div className="text-[10px] text-slate-500">{whaleRolling.bias}</div>
            </div>
            <div className="sm:text-right">
              <div className="text-[11px] text-slate-400">Largest Print in Window</div>
              <div className="font-mono font-bold tabular-nums text-slate-800 dark:text-slate-100">
                {whaleRolling.largest ? usdCompact(whaleRolling.largest.usd) : '—'}
              </div>
              <div className="text-[10px] font-mono text-slate-500">
                {whaleRolling.largest
                  ? `${whaleRolling.largest.buy ? 'Buy' : 'Sell'} ${whaleRolling.largest.q.toFixed(2)} @ ${tickFmt(whaleRolling.largest.p)} · ${whaleRolling.largest.ex}`
                  : 'Waiting for print'}
              </div>
            </div>
          </div>

          {/* Dual Rolling Window Whale Charts: Price vs Time (Qty xx.yy) + USD Value vs Time */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            {/* Left Chart: Price vs Time with Qty xx.yy Labels */}
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Price vs Time (Whale Qty xx.yy Labels)
                </span>
                <span>Left axis: Price · Dots: B/S Qty</span>
              </div>
              <div className="relative w-full h-[250px] overflow-hidden">
                <canvas
                  ref={whCanvasRef}
                  onMouseMove={(e) => {
                    const count = whaleRolling.buckets.length;
                    if (!count) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = e.clientX - rect.left - 64;
                    const pw = Math.max(60, rect.width - 64 - 58);
                    if (x < 0 || x > pw) {
                      setWhHoverBucketIdx(null);
                      return;
                    }
                    const idx = Math.min(count - 1, Math.max(0, Math.floor((x / pw) * count)));
                    setWhHoverBucketIdx(idx);
                  }}
                  onMouseLeave={() => setWhHoverBucketIdx(null)}
                  className="block w-full h-full cursor-crosshair"
                />
                {whHovered && (
                  <div className="absolute top-1 left-20 pointer-events-none px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 shadow text-[11px] font-mono tabular-nums space-y-0.5 max-w-xs">
                    <div className="text-slate-400">
                      {istStamp(whHovered.t0).slice(-8)}–{istStamp(whHovered.t1).slice(-8)} · {whHovered.prints.length} whale print{whHovered.prints.length === 1 ? '' : 's'}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-emerald-600 dark:text-emerald-400">
                        Buy {whHovered.prints.filter((p) => p.buy).reduce((s, p) => s + p.q, 0).toFixed(2)}
                      </span>
                      <span className="text-rose-600 dark:text-rose-400">
                        Sell {whHovered.prints.filter((p) => !p.buy).reduce((s, p) => s + p.q, 0).toFixed(2)}
                      </span>
                    </div>
                    {whHovered.prints.slice(0, 2).map((p) => (
                      <div key={p.id} className="text-[10px] text-slate-600 dark:text-slate-300 truncate">
                        {p.buy ? 'Buy' : 'Sell'} {p.q.toFixed(2)} @ {tickFmt(p.p)} ({p.ex})
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="text-[11px] font-mono text-slate-400">
                <BarChart2 className="w-3 h-3 inline mr-1" />
                Blue line: Price vs Time · Labeled dots: Qty (xx.yy) @ execution price · Amber dashed: net flow
              </div>
            </div>

            {/* Right Chart: Previous USD Value of Trade vs Time Chart */}
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  USD Value of Trade vs Time
                </span>
                <span>Left axis: USD $ · Right: Net Flow $</span>
              </div>
              <div className="relative w-full h-[250px] overflow-hidden">
                <canvas
                  ref={whUsdCanvasRef}
                  onMouseMove={(e) => {
                    const count = whaleRolling.buckets.length;
                    if (!count) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = e.clientX - rect.left - 64;
                    const pw = Math.max(60, rect.width - 64 - 58);
                    if (x < 0 || x > pw) {
                      setWhUsdHoverBucketIdx(null);
                      return;
                    }
                    const idx = Math.min(count - 1, Math.max(0, Math.floor((x / pw) * count)));
                    setWhUsdHoverBucketIdx(idx);
                  }}
                  onMouseLeave={() => setWhUsdHoverBucketIdx(null)}
                  className="block w-full h-full cursor-crosshair"
                />
                {whUsdHovered && (
                  <div className="absolute top-1 left-20 pointer-events-none px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 shadow text-[11px] font-mono tabular-nums space-y-0.5 max-w-xs">
                    <div className="text-slate-400">
                      {istStamp(whUsdHovered.t0).slice(-8)}–{istStamp(whUsdHovered.t1).slice(-8)} · {whUsdHovered.prints.length} whale print{whUsdHovered.prints.length === 1 ? '' : 's'}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-emerald-600 dark:text-emerald-400">
                        Buy {usdCompact(whUsdHovered.buyUsd)}
                      </span>
                      <span className="text-rose-600 dark:text-rose-400">
                        Sell {usdCompact(whUsdHovered.sellUsd)}
                      </span>
                    </div>
                    <div className="text-amber-600 dark:text-amber-400">
                      Rolling Net {whUsdHovered.cumNet >= 0 ? '+' : '-'}
                      {usdCompact(Math.abs(whUsdHovered.cumNet))}
                    </div>
                    {whUsdHovered.prints.slice(0, 2).map((p) => (
                      <div key={p.id} className="text-[10px] text-slate-600 dark:text-slate-300 truncate">
                        {p.buy ? 'Buy' : 'Sell'} {usdCompact(p.usd)} @ {tickFmt(p.p)} ({p.ex})
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
                <span>
                  <BarChart2 className="w-3 h-3 inline mr-1" />
                  Labeled dots: USD $ notional vs time · Amber curve: cumulative net whale flow
                </span>
                <span>
                  Window {istStamp(whaleRolling.winStart).slice(-8)} → {istStamp(whaleRolling.winEnd).slice(-8)} IST
                </span>
              </div>
            </div>
          </div>

          {/* Rolling Window Whale Prints Tape */}
          {whaleRolling.recentPrints.length > 0 && (
            <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200/70 dark:border-slate-800/80">
              <table className="w-full text-[11px] font-mono tabular-nums">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-1 px-2 text-left">Time</th>
                    <th className="py-1 px-2 text-left">Source</th>
                    <th className="py-1 px-2 text-right">Price</th>
                    <th className="py-1 px-2 text-right">Qty</th>
                    <th className="py-1 px-2 text-right">Notional</th>
                    <th className="py-1 px-2 text-right">Side</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {whaleRolling.recentPrints.slice(0, 60).map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-1 px-2 text-slate-500 whitespace-nowrap">
                        {istStamp(r.t).slice(-8)}
                      </td>
                      <td className="py-1 px-2 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {r.ex}
                      </td>
                      <td className="py-1 px-2 text-right whitespace-nowrap">{tickFmt(r.p)}</td>
                      <td className="py-1 px-2 text-right whitespace-nowrap">{r.q.toFixed(3)}</td>
                      <td className="py-1 px-2 text-right font-bold whitespace-nowrap">
                        {usdCompact(r.usd)}
                      </td>
                      <td
                        className={`py-1 px-2 text-right font-semibold whitespace-nowrap ${
                          r.buy
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {r.buy ? 'Buy' : 'Sell'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
