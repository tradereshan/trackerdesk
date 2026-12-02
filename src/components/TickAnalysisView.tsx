import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { PageSheetTable, SymbolSource, TickTrade } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { MK, binanceRest } from '../services/marketApi';
import { istStamp, tickFmt, usdCompact } from '../utils/format';

interface TickAnalysisViewProps {
  sym: string;
  src: SymbolSource;
  market: 'spot' | 'fut';
  active: boolean;
  theme?: string;
}

type FlatMode = 'ignore' | 'break' | 'strip';
type FlipDirFilter = 'all' | 'up' | 'down';
type TapeFilter = 'all' | 'directional' | 'flips' | 'up' | 'down';
type ScopeId = '10s' | '60s' | '300s' | '900s' | 't250' | 't500';

interface ExtendedTick extends TickTrade {
  id: number;
}

interface AnnotatedTick {
  tick: ExtendedTick;
  rawIdx: number;
  effDir: 1 | -1 | 0; // directional state under active flatMode (for streak tracking)
  seqCount: number; // 1-based counter for current directional run (0 when broken/flat)
  isFlip: boolean; // any directional reversal
  isQualifiedFlip: boolean; // directional reversal passing minFlipStreak + flipDirFilter
  priorRunLen: number;
  flatsInRun: number;
}

interface CompletedRun {
  id: number;
  dir: 1 | -1;
  length: number;
  startPx: number;
  endPx: number;
  deltaPx: number;
  deltaPct: number;
  durationMs: number;
  flats: number;
  usd: number;
  buys: number;
  sells: number;
  startTime: number;
  endTime: number;
}

interface FlipEvent {
  id: number;
  tickIdx: number; // index inside annotatedTicks
  t: number;
  fromDir: 1 | -1;
  toDir: 1 | -1;
  priorRunLen: number;
  priorMovePx: number;
  priorMovePct: number;
  priorDurationMs: number;
  priorFlats: number;
  price: number;
  nextRunLen: number;
  nextMovePct: number;
  isOngoingNext: boolean;
}

const SCOPE_OPTIONS: { id: ScopeId; label: string; sec?: number; count?: number }[] = [
  { id: '10s', label: '10s', sec: 10 },
  { id: '60s', label: '1m', sec: 60 },
  { id: '300s', label: '5m', sec: 300 },
  { id: '900s', label: '15m', sec: 900 },
  { id: 't250', label: '250 Ticks', count: 250 },
  { id: 't500', label: '500 Ticks', count: 500 },
];

const FLIP_STREAK_THRESHOLDS = [1, 2, 3, 5, 8];

function getCssColors() {
  const cs = getComputedStyle(document.documentElement);
  return {
    bg: cs.getPropertyValue('--card').trim() || '#0e131d',
    tx: cs.getPropertyValue('--text').trim() || '#f1f5f9',
    mute: cs.getPropertyValue('--mute').trim() || '#94a3b8',
    line: cs.getPropertyValue('--line').trim() || '#1e293b',
    grid: cs.getPropertyValue('--grid').trim() || '#151c28',
    up: cs.getPropertyValue('--up').trim() || '#10b981',
    down: cs.getPropertyValue('--down').trim() || '#ef4444',
    acc: cs.getPropertyValue('--accent').trim() || '#f59e0b',
    acc2: cs.getPropertyValue('--accent2').trim() || '#3b82f6',
  };
}

function fmtMsTime(ms: number): string {
  const base = istStamp(ms).slice(-8);
  const milli = String(Math.max(0, ms % 1000)).padStart(3, '0');
  return `${base}.${milli}`;
}

export const TickAnalysisView: React.FC<TickAnalysisViewProps> = ({
  sym,
  src,
  market,
  active,
  theme,
}) => {
  const [scope, setScope] = useState<ScopeId>('60s');
  const [flatMode, setFlatMode] = useState<FlatMode>('ignore');
  const [minFlipStreak, setMinFlipStreak] = useState<number>(2);
  const [flipDirFilter, setFlipDirFilter] = useState<FlipDirFilter>('all');
  const [tapeFilter, setTapeFilter] = useState<TapeFilter>('all');
  const [paused, setPaused] = useState(false);

  const [tape, setTape] = useState<ExtendedTick[]>([]);
  const [wsLive, setWsLive] = useState(false);
  const [resolvedMkt, setResolvedMkt] = useState<'spot' | 'fut'>(market);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const tapeRef = useRef<ExtendedTick[]>([]);
  const seenIdsRef = useRef<Set<number>>(new Set());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const seqCanvasRef = useRef<HTMLCanvasElement>(null);
  const histCanvasRef = useRef<HTMLCanvasElement>(null);

  const resetCapture = useCallback(() => {
    tapeRef.current = [];
    seenIdsRef.current.clear();
    setTape([]);
    setHoverIdx(null);
  }, []);

  useEffect(() => {
    resetCapture();
    setResolvedMkt(market);
  }, [sym, src, market, resetCapture]);

  // 1s clock tick so time-based windows slide cleanly
  useEffect(() => {
    if (!active || src !== 'bn' || paused) return;
    const iv = setInterval(() => {
      if (!document.hidden && !pausedRef.current) setNowTick(Date.now());
    }, 1000);
    return () => clearInterval(iv);
  }, [active, src, paused]);

  // Preload recent trades via Binance REST (with spot->fut fallback) + subscribe live @trade WS
  useEffect(() => {
    if (!active || src !== 'bn' || !sym) {
      setWsLive(false);
      return;
    }
    let alive = true;
    let ws: WebSocket | null = null;
    let reconTimer: ReturnType<typeof setTimeout> | null = null;
    let host = 0;
    let activeMkt: 'spot' | 'fut' = market;
    const cleanSym = sym.trim().toUpperCase();

    const pushTrade = (id: number, t: number, p: number, q: number, buy: boolean) => {
      if (!(p > 0) || !Number.isFinite(t)) return;
      if (Number.isFinite(id) && id > 0 && seenIdsRef.current.has(id)) return;
      if (Number.isFinite(id) && id > 0) {
        seenIdsRef.current.add(id);
        if (seenIdsRef.current.size > 40000) {
          seenIdsRef.current.clear();
        }
      }
      const arr = tapeRef.current;
      const prev = arr[arr.length - 1];
      const delta = prev ? p - prev.p : 0;
      const dir = delta > 0 ? 1 : delta < 0 ? -1 : 0;
      arr.push({
        id: Number.isFinite(id) ? id : Date.now() + arr.length,
        t,
        p,
        q: Number.isFinite(q) ? q : 0,
        delta,
        dir,
        buy,
      });
      if (arr.length > 25000) arr.splice(0, arr.length - 25000);
    };

    const scheduleFlush = () => {
      if (pausedRef.current || flushTimerRef.current) return;
      flushTimerRef.current = setTimeout(() => {
        flushTimerRef.current = null;
        if (alive && !pausedRef.current) {
          setTape([...tapeRef.current]);
          setNowTick(Date.now());
        }
      }, 180);
    };

    const openSocket = (mkt: 'spot' | 'fut') => {
      if (!alive) return;
      const hosts = MK[mkt].ws;
      ws = new WebSocket(`${hosts[host % hosts.length]}/ws/${cleanSym.toLowerCase()}@trade`);
      ws.onopen = () => {
        if (alive) setWsLive(true);
      };
      ws.onmessage = (e) => {
        if (!alive) return;
        let d: any;
        try {
          d = JSON.parse(e.data);
        } catch {
          return;
        }
        const p = Number(d.p);
        const q = Number(d.q);
        const t = Number(d.T || d.E || Date.now());
        const id = Number(d.t || 0);
        pushTrade(id, t, p, q, !d.m);
        scheduleFlush();
      };
      ws.onclose = () => {
        if (!alive) return;
        setWsLive(false);
        reconTimer = setTimeout(() => {
          host++;
          openSocket(activeMkt);
        }, 1800);
      };
    };

    const bootstrap = async () => {
      type RestTrade = { id: number; time: number; price: string; qty: string; isBuyerMaker: boolean };
      let rows: RestTrade[] | null = null;
      try {
        rows = await binanceRest<RestTrade[]>(activeMkt, `/trades?symbol=${cleanSym}&limit=1000`);
      } catch {
        const alt: 'spot' | 'fut' = activeMkt === 'spot' ? 'fut' : 'spot';
        try {
          rows = await binanceRest<RestTrade[]>(alt, `/trades?symbol=${cleanSym}&limit=1000`);
          activeMkt = alt;
        } catch {
          rows = null;
        }
      }
      if (!alive) return;
      setResolvedMkt(activeMkt);
      if (rows && rows.length) {
        const sorted = [...rows].sort((a, b) => a.time - b.time || a.id - b.id);
        for (const r of sorted) {
          pushTrade(Number(r.id), Number(r.time), Number(r.price), Number(r.qty), !r.isBuyerMaker);
        }
        if (!pausedRef.current) {
          setTape([...tapeRef.current]);
          setNowTick(Date.now());
        }
      }
      openSocket(activeMkt);
    };

    bootstrap();

    return () => {
      alive = false;
      if (reconTimer) clearTimeout(reconTimer);
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.close();
      }
    };
  }, [active, src, sym, market]);

  // Resume flush if user clicks Play after pausing
  useEffect(() => {
    if (!paused) {
      setTape([...tapeRef.current]);
      setNowTick(Date.now());
    }
  }, [paused]);

  const scopeCfg = useMemo(
    () => SCOPE_OPTIONS.find((s) => s.id === scope) || SCOPE_OPTIONS[1],
    [scope]
  );

  // Core Sequential Up / Down Tick Counter + Flat & Flip Filtering Analytics Engine
  const analytics = useMemo(() => {
    let rawSlice: ExtendedTick[] = [];
    if (scopeCfg.count) {
      rawSlice = tape.slice(-scopeCfg.count);
    } else {
      const cut = nowTick - (scopeCfg.sec || 60) * 1000;
      rawSlice = tape.filter((x) => x.t >= cut);
    }

    const totalRaw = rawSlice.length;
    const rawUp = rawSlice.filter((x) => x.dir > 0).length;
    const rawDown = rawSlice.filter((x) => x.dir < 0).length;
    const rawFlat = totalRaw - rawUp - rawDown;
    const flatPct = totalRaw > 0 ? (rawFlat / totalRaw) * 100 : 0;

    // Recompute deltas on stripped ticks if flatMode === 'strip'
    const workingTicks: { tick: ExtendedTick; dir: 1 | -1 | 0; delta: number }[] = [];
    if (flatMode === 'strip') {
      let prevPx: number | null = null;
      for (const tr of rawSlice) {
        if (prevPx === null) {
          prevPx = tr.p;
          if (tr.dir !== 0) {
            workingTicks.push({ tick: tr, dir: tr.dir > 0 ? 1 : -1, delta: tr.delta });
          }
          continue;
        }
        const d = tr.p - prevPx;
        if (d === 0) continue; // Strip flat prices cleanly
        prevPx = tr.p;
        workingTicks.push({
          tick: { ...tr, delta: d, dir: d > 0 ? 1 : -1 },
          dir: d > 0 ? 1 : -1,
          delta: d,
        });
      }
    } else {
      for (const tr of rawSlice) {
        workingTicks.push({
          tick: tr,
          dir: tr.dir > 0 ? 1 : tr.dir < 0 ? -1 : 0,
          delta: tr.delta,
        });
      }
    }

    const annotated: AnnotatedTick[] = [];
    const completedRuns: CompletedRun[] = [];
    const rawFlips: FlipEvent[] = [];

    let activeDir: 1 | -1 | 0 = 0;
    let curLen = 0;
    let curStartPx = 0;
    let curStartTime = 0;
    let curFlats = 0;
    let curUsd = 0;
    let curBuys = 0;
    let curSells = 0;
    let runSeqId = 0;

    // Last non-flat run tracked even if flatMode === 'break' broke the active streak
    let lastNonZeroDir: 1 | -1 | 0 = 0;
    let lastNonZeroRun: CompletedRun | null = null;

    const closeCurrentRun = (endPx: number, endTime: number): CompletedRun | null => {
      if (activeDir === 0 || curLen === 0) return null;
      const deltaPx = endPx - curStartPx;
      const deltaPct = curStartPx > 0 ? (deltaPx / curStartPx) * 100 : 0;
      const run: CompletedRun = {
        id: ++runSeqId,
        dir: activeDir,
        length: curLen,
        startPx: curStartPx,
        endPx,
        deltaPx,
        deltaPct,
        durationMs: Math.max(0, endTime - curStartTime),
        flats: curFlats,
        usd: curUsd,
        buys: curBuys,
        sells: curSells,
        startTime: curStartTime,
        endTime,
      };
      completedRuns.push(run);
      lastNonZeroDir = activeDir;
      lastNonZeroRun = run;
      return run;
    };

    for (let i = 0; i < workingTicks.length; i++) {
      const { tick } = workingTicks[i];
      const d = workingTicks[i].dir;
      const notional = tick.p * tick.q;

      let isFlip = false;
      let isQualifiedFlip = false;
      let priorLenForAnnot = 0;

      if (d === 0) {
        if (flatMode === 'break') {
          if (activeDir !== 0 && curLen > 0) {
            closeCurrentRun(tick.p, tick.t);
          }
          activeDir = 0;
          curLen = 0;
          curFlats = 1;
          curStartPx = tick.p;
          curStartTime = tick.t;
          curUsd = notional;
          curBuys = tick.buy ? 1 : 0;
          curSells = tick.buy ? 0 : 1;
          annotated.push({
            tick,
            rawIdx: i,
            effDir: 0,
            seqCount: 0,
            isFlip: false,
            isQualifiedFlip: false,
            priorRunLen: 0,
            flatsInRun: 1,
          });
        } else {
          // flatMode === 'ignore' -> carry current directional streak forward
          if (activeDir !== 0) {
            curFlats++;
            curUsd += notional;
            if (tick.buy) curBuys++;
            else curSells++;
          }
          annotated.push({
            tick,
            rawIdx: i,
            effDir: activeDir,
            seqCount: curLen,
            isFlip: false,
            isQualifiedFlip: false,
            priorRunLen: 0,
            flatsInRun: curFlats,
          });
        }
        continue;
      }

      // Directional Up (+1) or Down (-1) tick
      if (activeDir === d) {
        curLen++;
        curUsd += notional;
        if (tick.buy) curBuys++;
        else curSells++;
      } else {
        // Transition into a new direction
        const prevTick = i > 0 ? workingTicks[i - 1].tick : tick;
        let closedPrior: CompletedRun | null = null;
        if (activeDir !== 0 && curLen > 0) {
          closedPrior = closeCurrentRun(prevTick.p, prevTick.t);
        } else if (lastNonZeroDir !== 0 && lastNonZeroDir !== d && lastNonZeroRun) {
          // Under break-on-flat mode, remember the last directional run before the flat pause
          closedPrior = lastNonZeroRun;
        }

        if (closedPrior && closedPrior.dir !== d) {
          isFlip = true;
          priorLenForAnnot = closedPrior.length;
          const dirOk =
            flipDirFilter === 'all' ||
            (flipDirFilter === 'up' && d === 1) ||
            (flipDirFilter === 'down' && d === -1);
          if (closedPrior.length >= minFlipStreak && dirOk) {
            isQualifiedFlip = true;
            // Update nextRunLen of the previous FlipEvent when we know how long this closed run lasted
            if (rawFlips.length > 0) {
              const prevFlip = rawFlips[rawFlips.length - 1];
              if (prevFlip.isOngoingNext) {
                prevFlip.nextRunLen = closedPrior.length;
                prevFlip.nextMovePct = closedPrior.deltaPct;
                prevFlip.isOngoingNext = false;
              }
            }
            rawFlips.push({
              id: rawFlips.length + 1,
              tickIdx: annotated.length,
              t: tick.t,
              fromDir: closedPrior.dir,
              toDir: d,
              priorRunLen: closedPrior.length,
              priorMovePx: closedPrior.deltaPx,
              priorMovePct: closedPrior.deltaPct,
              priorDurationMs: closedPrior.durationMs,
              priorFlats: closedPrior.flats,
              price: tick.p,
              nextRunLen: 1,
              nextMovePct: 0,
              isOngoingNext: true,
            });
          }
        }

        // Start new run anchored just prior to the move
        activeDir = d;
        curLen = 1;
        curStartPx = prevTick.p;
        curStartTime = prevTick.t;
        curFlats = 0;
        curUsd = notional;
        curBuys = tick.buy ? 1 : 0;
        curSells = tick.buy ? 0 : 1;
      }

      annotated.push({
        tick,
        rawIdx: i,
        effDir: activeDir,
        seqCount: curLen,
        isFlip,
        isQualifiedFlip,
        priorRunLen: priorLenForAnnot,
        flatsInRun: curFlats,
      });
    }

    // Patch ongoing FlipEvent nextRunLen with current active streak
    const latestTick = workingTicks[workingTicks.length - 1]?.tick || null;
    if (rawFlips.length > 0) {
      const lastF = rawFlips[rawFlips.length - 1];
      if (lastF.isOngoingNext && curLen > 0) {
        lastF.nextRunLen = curLen;
        lastF.nextMovePct =
          curStartPx > 0 && latestTick ? ((latestTick.p - curStartPx) / curStartPx) * 100 : 0;
      }
    }

    const currentRun: CompletedRun | null =
      activeDir !== 0 && curLen > 0 && latestTick
        ? {
            id: runSeqId + 1,
            dir: activeDir,
            length: curLen,
            startPx: curStartPx,
            endPx: latestTick.p,
            deltaPx: latestTick.p - curStartPx,
            deltaPct: curStartPx > 0 ? ((latestTick.p - curStartPx) / curStartPx) * 100 : 0,
            durationMs: Math.max(0, latestTick.t - curStartTime),
            flats: curFlats,
            usd: curUsd,
            buys: curBuys,
            sells: curSells,
            startTime: curStartTime,
            endTime: latestTick.t,
          }
        : null;

    const allRuns = currentRun ? [...completedRuns, currentRun] : completedRuns;
    const upRuns = allRuns.filter((r) => r.dir === 1);
    const downRuns = allRuns.filter((r) => r.dir === -1);

    const maxUpStreak = upRuns.reduce((m, r) => Math.max(m, r.length), 0);
    const maxDownStreak = downRuns.reduce((m, r) => Math.max(m, r.length), 0);
    const avgUpLen = upRuns.length
      ? upRuns.reduce((s, r) => s + r.length, 0) / upRuns.length
      : 0;
    const avgDownLen = downRuns.length
      ? downRuns.reduce((s, r) => s + r.length, 0) / downRuns.length
      : 0;

    // Distribution buckets: 1, 2, 3, 4, 5, 6-7, 8+
    const buckets = [
      { key: '1', label: '1', min: 1, max: 1, up: 0, down: 0, avgMoveBps: 0, _moveSum: 0 },
      { key: '2', label: '2', min: 2, max: 2, up: 0, down: 0, avgMoveBps: 0, _moveSum: 0 },
      { key: '3', label: '3', min: 3, max: 3, up: 0, down: 0, avgMoveBps: 0, _moveSum: 0 },
      { key: '4', label: '4', min: 4, max: 4, up: 0, down: 0, avgMoveBps: 0, _moveSum: 0 },
      { key: '5', label: '5', min: 5, max: 5, up: 0, down: 0, avgMoveBps: 0, _moveSum: 0 },
      { key: '6-7', label: '6–7', min: 6, max: 7, up: 0, down: 0, avgMoveBps: 0, _moveSum: 0 },
      { key: '8+', label: '8+', min: 8, max: Infinity, up: 0, down: 0, avgMoveBps: 0, _moveSum: 0 },
    ];
    for (const r of allRuns) {
      const b = buckets.find((x) => r.length >= x.min && r.length <= x.max);
      if (!b) continue;
      if (r.dir === 1) b.up++;
      else b.down++;
      b._moveSum += Math.abs(r.deltaPct) * 100; // bps
    }
    for (const b of buckets) {
      const cnt = b.up + b.down;
      b.avgMoveBps = cnt > 0 ? b._moveSum / cnt : 0;
    }

    // Continuation vs Reversal probability from captured runs
    const streakProbabilities = [1, 2, 3, 4, 5].map((k) => {
      const reached = completedRuns.filter((r) => r.length >= k);
      const continued = reached.filter((r) => r.length > k);
      const contPct = reached.length > 0 ? (continued.length / reached.length) * 100 : null;
      return {
        k,
        samples: reached.length,
        contPct,
        flipPct: contPct != null ? 100 - contPct : null,
      };
    });

    // Overall speed, volume, delta, buys/sells
    const firstTick = rawSlice[0];
    const lastTick = rawSlice[rawSlice.length - 1];
    const netChange = firstTick && lastTick ? lastTick.p - firstTick.p : 0;
    const netPct = firstTick?.p ? (netChange / firstTick.p) * 100 : 0;
    const spanSec =
      firstTick && lastTick && lastTick.t > firstTick.t
        ? (lastTick.t - firstTick.t) / 1000
        : scopeCfg.sec || 1;
    const speed = spanSec > 0 ? totalRaw / spanSec : 0;
    const meanGapMs =
      totalRaw > 1 && firstTick && lastTick ? (lastTick.t - firstTick.t) / (totalRaw - 1) : null;

    let buys = 0;
    let buyUsd = 0;
    let sellUsd = 0;
    let totalQty = 0;
    for (const x of rawSlice) {
      totalQty += x.q;
      const usd = x.p * x.q;
      if (x.buy) {
        buys++;
        buyUsd += usd;
      } else {
        sellUsd += usd;
      }
    }
    const sells = totalRaw - buys;
    const directionalCount = rawUp + rawDown;
    const directionalFlips = completedRuns.length > 0 ? completedRuns.length - (currentRun ? 0 : 0) : 0;
    const totalAllFlips = annotated.filter((a) => a.isFlip).length;
    const flipRatePct = directionalCount > 0 ? (totalAllFlips / directionalCount) * 100 : 0;

    const upFlipsCount = rawFlips.filter((f) => f.toDir === 1).length;
    const downFlipsCount = rawFlips.filter((f) => f.toDir === -1).length;
    const avgPostFlipFollow = rawFlips.length
      ? rawFlips.reduce((s, f) => s + f.nextRunLen, 0) / rawFlips.length
      : 0;

    // Tape rows matching user filter
    const filteredTape = annotated
      .filter((row) => {
        if (tapeFilter === 'directional') return row.tick.dir !== 0;
        if (tapeFilter === 'flips') return row.isQualifiedFlip;
        if (tapeFilter === 'up') return row.tick.dir > 0;
        if (tapeFilter === 'down') return row.tick.dir < 0;
        return true;
      })
      .slice(-180)
      .reverse();

    const lastCompletedRun = completedRuns[completedRuns.length - 1] || null;
    const lastQualifiedFlip = rawFlips[rawFlips.length - 1] || null;

    return {
      totalRaw,
      rawUp,
      rawDown,
      rawFlat,
      flatPct,
      annotated,
      currentRun,
      lastCompletedRun,
      lastQualifiedFlip,
      completedRuns,
      allRuns,
      rawFlips,
      recentFlips: [...rawFlips].reverse(),
      upFlipsCount,
      downFlipsCount,
      avgPostFlipFollow,
      maxUpStreak,
      maxDownStreak,
      avgUpLen,
      avgDownLen,
      buckets,
      streakProbabilities,
      netChange,
      netPct,
      speed,
      meanGapMs,
      buys,
      sells,
      buyUsd,
      sellUsd,
      totalQty,
      totalAllFlips,
      directionalFlips,
      flipRatePct,
      filteredTape,
      lastPx: lastTick?.p ?? null,
    };
  }, [tape, scopeCfg, flatMode, minFlipStreak, flipDirFilter, tapeFilter, nowTick]);

  const ticksSheetTables = useMemo<PageSheetTable[]>(() => {
    return [
      {
        tabName: 'Crypto - Tick Analysis',
        description: `${sym} (${resolvedMkt}) tick tape (${scopeCfg.label})`,
        headers: ['Symbol', 'Market', 'TradeId', 'Time_ISO', 'Price', 'Qty', 'NotionalUSD', 'Side', 'Dir', 'SeqCount', 'IsFlip'],
        rows: analytics.filteredTape.map((row) => [
          sym,
          resolvedMkt,
          row.tick.id,
          new Date(row.tick.t).toISOString(),
          row.tick.p,
          row.tick.q,
          Number((row.tick.p * row.tick.q).toFixed(2)),
          row.tick.buy ? 'BUY' : 'SELL',
          row.effDir === 1 ? 'UP' : row.effDir === -1 ? 'DOWN' : 'FLAT',
          row.seqCount,
          row.isFlip ? 'Yes' : 'No',
        ]),
      },
    ];
  }, [analytics.filteredTape, sym, resolvedMkt, scopeCfg.label]);

  usePublishPageSheet('ticks', ticksSheetTables);

  // Draw Canvas 1: Live Tick Sequence Price Ladder + Sequential Run Coloring & Filtered Flip Badges
  useEffect(() => {
    const cv = seqCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(300, host.clientWidth || 560);
      const H = 260;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const C = getCssColors();
      const pad = { l: 64, r: 18, t: 22, b: 24 };
      const pw = Math.max(60, W - pad.l - pad.r);
      const ph = Math.max(60, H - pad.t - pad.b);

      const pts = analytics.annotated;
      if (pts.length < 2) {
        g.fillStyle = C.mute;
        g.font = '11px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(
          src !== 'bn'
            ? 'Select a Binance crypto pair to stream live tick sequences.'
            : 'Waiting for sequential ticks…',
          W / 2,
          H / 2
        );
        return;
      }

      const prices = pts.map((p) => p.tick.p);
      const minP = Math.min(...prices);
      const maxP = Math.max(...prices);
      const range = maxP - minP;
      const padP = Math.max(maxP * 0.00015, range * 0.14);
      const lo = minP - padP;
      const hi = maxP + padP;
      const xOf = (idx: number) => pad.l + (idx / Math.max(1, pts.length - 1)) * pw;
      const yOf = (p: number) => pad.t + ph - ((p - lo) / Math.max(1e-9, hi - lo)) * ph;

      // Horizontal price grid + Y-axis labels
      g.font = '10px "JetBrains Mono", monospace';
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
        const val = lo + frac * (hi - lo);
        const y = pad.t + ph - frac * ph;
        g.strokeStyle = C.grid;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(pad.l, y);
        g.lineTo(pad.l + pw, y);
        g.stroke();
        g.fillStyle = C.mute;
        g.fillText(tickFmt(val), pad.l - 6, y);
      }

      // Draw colored step/line segments based on active sequential direction
      g.lineWidth = 1.9;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const x0 = xOf(i - 1);
        const y0 = yOf(a.tick.p);
        const x1 = xOf(i);
        const y1 = yOf(b.tick.p);
        g.strokeStyle = b.effDir > 0 ? C.up : b.effDir < 0 ? C.down : C.mute;
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();
      }

      // Subtle dots on flat or directional points when point density is reasonable
      if (pts.length <= 220) {
        for (let i = 0; i < pts.length; i++) {
          const it = pts[i];
          const x = xOf(i);
          const y = yOf(it.tick.p);
          g.fillStyle =
            it.tick.dir === 0
              ? C.mute
              : it.effDir > 0
                ? C.up
                : C.down;
          g.beginPath();
          g.arc(x, y, it.tick.dir === 0 ? 1.8 : 2.3, 0, Math.PI * 2);
          g.fill();
        }
      }

      // Plot collision-free Qualified Flip labels (priorRun >= minFlipStreak)
      const placedBoxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
      const flipPts = pts
        .map((item, i) => ({ item, i }))
        .filter((x) => x.item.isQualifiedFlip);

      const boxH = 15;
      g.font = '600 9.5px "JetBrains Mono", monospace';
      // Prioritize newest & strongest prior streaks for label visibility
      const prioritized = [...flipPts].sort(
        (a, b) => b.item.priorRunLen - a.item.priorRunLen || b.i - a.i
      );

      for (const { item, i } of prioritized) {
        if (placedBoxes.length >= 16) break;
        const x = xOf(i);
        const y = yOf(item.tick.p);
        const toUp = item.effDir > 0;
        const col = toUp ? C.up : C.down;

        // Flip diamond marker
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(x, y - 4.5);
        g.lineTo(x + 4.5, y);
        g.lineTo(x, y + 4.5);
        g.lineTo(x - 4.5, y);
        g.closePath();
        g.fill();

        const label = `${toUp ? '▲' : '▼'} Flip (${item.priorRunLen})`;
        const tw = g.measureText(label).width;
        const boxW = Math.ceil(tw + 9);
        const boxLeft = Math.max(pad.l + 2, Math.min(pad.l + pw - boxW - 2, x - boxW / 2));

        const offsets = toUp
          ? [10, -(10 + boxH), 27, -(27 + boxH)]
          : [-(10 + boxH), 10, -(27 + boxH), 27];
        let chosenY0: number | null = null;
        for (const dy of offsets) {
          const y0 = y + dy;
          if (y0 < pad.t + 1 || y0 + boxH > pad.t + ph - 1) continue;
          const x0 = boxLeft;
          const x1 = boxLeft + boxW;
          const y1 = y0 + boxH;
          const collides = placedBoxes.some(
            (b) => !(x1 + 3 < b.x0 || x0 - 3 > b.x1 || y1 + 2 < b.y0 || y0 - 2 > b.y1)
          );
          if (!collides) {
            chosenY0 = y0;
            placedBoxes.push({ x0, y0, x1, y1 });
            break;
          }
        }
        if (chosenY0 == null) continue;

        g.strokeStyle = col;
        g.globalAlpha = 0.7;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x, chosenY0 > y ? y + 4 : y - 4);
        g.lineTo(x, chosenY0 > y ? chosenY0 : chosenY0 + boxH);
        g.stroke();
        g.globalAlpha = 1;

        g.beginPath();
        g.roundRect(boxLeft, chosenY0, boxW, boxH, 3);
        g.fillStyle = C.bg;
        g.fill();
        g.strokeStyle = col;
        g.lineWidth = 1;
        g.stroke();

        g.fillStyle = col;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(label, boxLeft + boxW / 2, chosenY0 + boxH / 2 + 0.5);
      }

      // Highlight latest active point + current sequential label
      const lastIdx = pts.length - 1;
      const lastItem = pts[lastIdx];
      const lx = xOf(lastIdx);
      const ly = yOf(lastItem.tick.p);
      const lastCol = lastItem.effDir > 0 ? C.up : lastItem.effDir < 0 ? C.down : C.mute;
      g.fillStyle = lastCol;
      g.beginPath();
      g.arc(lx, ly, 4, 0, Math.PI * 2);
      g.fill();

      // Hover crosshair
      if (hoverIdx != null && pts[hoverIdx]) {
        const hx = xOf(hoverIdx);
        const hy = yOf(pts[hoverIdx].tick.p);
        g.strokeStyle = C.tx;
        g.globalAlpha = 0.28;
        g.lineWidth = 1;
        g.setLineDash([3, 3]);
        g.beginPath();
        g.moveTo(hx, pad.t);
        g.lineTo(hx, pad.t + ph);
        g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;

        g.fillStyle = C.acc2;
        g.beginPath();
        g.arc(hx, hy, 4.5, 0, Math.PI * 2);
        g.fill();
      }

      // X-axis tick index & timestamps
      g.fillStyle = C.mute;
      g.font = '10px "JetBrains Mono", monospace';
      g.textBaseline = 'top';
      for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
        const idx = Math.min(pts.length - 1, Math.round(frac * (pts.length - 1)));
        const x = xOf(idx);
        g.textAlign = frac === 0 ? 'left' : frac === 1 ? 'right' : 'center';
        g.fillText(istStamp(pts[idx].tick.t).slice(-8), x, pad.t + ph + 6);
      }
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [analytics.annotated, hoverIdx, src, theme]);

  // Draw Canvas 2: Sequential Run-Length Histogram (Up vs Down Runs) + Min Flip Filter Threshold
  useEffect(() => {
    const cv = histCanvasRef.current;
    if (!cv || !cv.parentElement) return;
    const render = () => {
      const host = cv.parentElement;
      if (!host) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(260, host.clientWidth || 380);
      const H = 200;
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);

      const C = getCssColors();
      const pad = { l: 38, r: 12, t: 18, b: 26 };
      const pw = Math.max(60, W - pad.l - pad.r);
      const ph = Math.max(50, H - pad.t - pad.b);
      const { buckets } = analytics;

      const maxCnt = Math.max(1, ...buckets.map((b) => Math.max(b.up, b.down)));
      const slot = pw / buckets.length;
      const bw = Math.max(6, Math.min(22, slot * 0.34));

      // Grid lines
      g.font = '10px "JetBrains Mono", monospace';
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      for (const frac of [0, 0.5, 1]) {
        const y = pad.t + ph - frac * ph;
        g.strokeStyle = C.grid;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(pad.l, y);
        g.lineTo(pad.l + pw, y);
        g.stroke();
        g.fillStyle = C.mute;
        g.fillText(String(Math.round(maxCnt * frac)), pad.l - 5, y);
      }

      buckets.forEach((b, i) => {
        const cx = pad.l + i * slot + slot / 2;
        const qualifies = b.max >= minFlipStreak;
        const alpha = qualifies ? 0.88 : 0.28;

        const uh = (b.up / maxCnt) * ph;
        const dh = (b.down / maxCnt) * ph;

        if (uh > 0.5) {
          g.fillStyle = C.up;
          g.globalAlpha = alpha;
          g.fillRect(cx - bw - 1, pad.t + ph - uh, bw, uh);
        }
        if (dh > 0.5) {
          g.fillStyle = C.down;
          g.globalAlpha = alpha;
          g.fillRect(cx + 1, pad.t + ph - dh, bw, dh);
        }
        g.globalAlpha = 1;

        // Top numeric counts when space permits
        g.font = '9px "JetBrains Mono", monospace';
        g.textAlign = 'center';
        g.textBaseline = 'bottom';
        if (b.up > 0) {
          g.fillStyle = C.up;
          g.fillText(String(b.up), cx - bw / 2 - 1, Math.max(pad.t + 10, pad.t + ph - uh - 2));
        }
        if (b.down > 0) {
          g.fillStyle = C.down;
          g.fillText(String(b.down), cx + bw / 2 + 1, Math.max(pad.t + 10, pad.t + ph - dh - 2));
        }

        // Bucket label
        g.fillStyle = qualifies ? C.tx : C.mute;
        g.font = '10px "JetBrains Mono", monospace';
        g.textBaseline = 'top';
        g.fillText(b.label, cx, pad.t + ph + 7);
      });

      // Vertical threshold marker showing active minFlipStreak cut
      const threshIdx = buckets.findIndex((b) => minFlipStreak >= b.min && minFlipStreak <= b.max);
      if (threshIdx > 0) {
        const tx = pad.l + threshIdx * slot;
        g.strokeStyle = C.acc;
        g.lineWidth = 1.25;
        g.setLineDash([4, 3]);
        g.beginPath();
        g.moveTo(tx, pad.t);
        g.lineTo(tx, pad.t + ph);
        g.stroke();
        g.setLineDash([]);

        g.fillStyle = C.acc;
        g.font = '600 9.5px "JetBrains Mono", monospace';
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.fillText(`Flip ≥${minFlipStreak}`, tx + 4, pad.t + 2);
      }
    };

    render();
    const ro = new ResizeObserver(render);
    ro.observe(cv.parentElement);
    return () => ro.disconnect();
  }, [analytics.buckets, minFlipStreak, theme]);

  const hoveredTick = hoverIdx != null ? analytics.annotated[hoverIdx] : null;
  const totalDirBar = analytics.totalRaw || 1;
  const recentStrip = analytics.annotated.slice(-32);
  const curRun = analytics.currentRun;
  const prevRun = analytics.lastCompletedRun;
  const lastFlip = analytics.lastQualifiedFlip;

  return (
    <div className="space-y-4">
      {/* SECTION 1: WORKSPACE TOOLBAR + SEQUENTIAL COUNTER + FLAT/FLIP CONTROLS */}
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Sequential Tick Counter & Flip Analytics ({sym})
            </h2>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {src !== 'bn'
                ? 'Live tick analysis is only available for Binance crypto pairs.'
                : wsLive
                  ? `Binance ${resolvedMkt === 'fut' ? 'USD-M Futures' : 'Spot'} @trade · ${tape.length.toLocaleString()} captured${paused ? ' · Paused' : ''}`
                  : 'Connecting to Binance trade stream…'}
            </p>
          </div>

          {/* Interactive Controls Row */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Window / Tick Count Scope */}
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              {SCOPE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScope(opt.id)}
                  className={`px-2 py-1 rounded font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                    scope === opt.id
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 cursor-pointer ${
                paused
                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{paused ? 'Resume' : 'Pause'}</span>
            </button>

            <button
              type="button"
              onClick={resetCapture}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {/* Filter Bar: Flat Handling + Min Flip Streak + Flip Direction */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Flat Filter:
              </span>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
                {(
                  [
                    ['ignore', 'Ignore Flat (Hold Run)'],
                    ['break', 'Break on Flat'],
                    ['strip', 'Exclude Flats'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFlatMode(id)}
                    className={`px-2 py-1 rounded font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                      flatMode === id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Flip Min Streak:
              </span>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
                {FLIP_STREAK_THRESHOLDS.map((th) => (
                  <button
                    key={th}
                    type="button"
                    onClick={() => setMinFlipStreak(th)}
                    className={`px-2 py-1 rounded font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                      minFlipStreak === th
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {th}+ ticks
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Flip Side:
              </span>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
                {(
                  [
                    ['all', 'All Flips'],
                    ['up', 'Down → Up'],
                    ['down', 'Up → Down'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFlipDirFilter(id)}
                    className={`px-2 py-1 rounded font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                      flipDirFilter === id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 4-Column Unboxed Sequential Counter & Flip Analytics KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
          {/* KPI 1: Active Sequential Counter */}
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Live Sequential Tick Counter
            </div>
            <div
              className={`text-2xl font-mono font-bold tabular-nums tracking-tight ${
                curRun
                  ? curRun.dir > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {curRun
                ? `${curRun.dir > 0 ? `+${curRun.length} UP` : `-${curRun.length} DOWN`}`
                : analytics.totalRaw > 0
                  ? '0 · FLAT BREAK'
                  : '—'}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {curRun
                ? `${curRun.deltaPx >= 0 ? '+' : ''}${tickFmt(curRun.deltaPx)} (${
                    curRun.deltaPct >= 0 ? '+' : ''
                  }${curRun.deltaPct.toFixed(4)}%) · ${curRun.flats} flat filtered`
                : 'Waiting for directional tick'}
            </div>
          </div>

          {/* KPI 2: Last Completed Sequential Run & Flip */}
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Last Sequential Run / Filtered Flip
            </div>
            <div className="text-lg font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {prevRun ? (
                <span
                  className={
                    prevRun.dir > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {prevRun.length} {prevRun.dir > 0 ? 'UP' : 'DOWN'}
                </span>
              ) : (
                '—'
              )}
              {lastFlip && (
                <span className="text-slate-500 dark:text-slate-400 text-xs font-normal ml-2">
                  · Last ≥{minFlipStreak} Flip:{' '}
                  <strong
                    className={
                      lastFlip.toDir > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }
                  >
                    {lastFlip.fromDir > 0 ? 'U→D' : 'D→U'} ({lastFlip.priorRunLen})
                  </strong>
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {lastFlip
                ? `@ ${tickFmt(lastFlip.price)} · ${istStamp(lastFlip.t).slice(-8)} · Next run ${lastFlip.nextRunLen}`
                : prevRun
                  ? `${prevRun.deltaPx >= 0 ? '+' : ''}${tickFmt(prevRun.deltaPx)} over ${(
                      prevRun.durationMs / 1000
                    ).toFixed(1)}s`
                  : 'No completed run in window'}
            </div>
          </div>

          {/* KPI 3: Flip & Flat Filtering Analytics */}
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Qualified Flips & Flat Filtering
            </div>
            <div className="text-lg font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {analytics.rawFlips.length}{' '}
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                flips (D→U {analytics.upFlipsCount} / U→D {analytics.downFlipsCount})
              </span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              All flip rate {analytics.flipRatePct.toFixed(1)}% · Flat share{' '}
              {analytics.flatPct.toFixed(1)}% ({analytics.rawFlat.toLocaleString()} flat)
            </div>
          </div>

          {/* KPI 4: Window Microstructure & Run Averages */}
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Peak Streaks & Tape Pace
            </div>
            <div className="text-lg font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
              <span className="text-emerald-600 dark:text-emerald-400">
                Max +{analytics.maxUpStreak}
              </span>
              {' / '}
              <span className="text-rose-600 dark:text-rose-400">
                -{analytics.maxDownStreak}
              </span>
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-2">
                {analytics.speed.toFixed(1)}/s
              </span>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Avg run: {analytics.avgUpLen.toFixed(1)} up / {analytics.avgDownLen.toFixed(1)} down ·
              Gap {analytics.meanGapMs == null ? '—' : `${analytics.meanGapMs.toFixed(0)}ms`}
            </div>
          </div>
        </div>

        {/* Last 32 Sequential Ticks Visual Strip (oldest → newest) */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
            <span>Last 32 Sequential Ticks (oldest → live · ticks grouped by {flatMode} flat mode)</span>
            <span className="tabular-nums">
              Up {analytics.rawUp} ({((analytics.rawUp / totalDirBar) * 100).toFixed(0)}%) · Down{' '}
              {analytics.rawDown} ({((analytics.rawDown / totalDirBar) * 100).toFixed(0)}%) · Flat{' '}
              {analytics.rawFlat} · Net{' '}
              <strong
                className={
                  analytics.netChange > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : analytics.netChange < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : ''
                }
              >
                {analytics.netChange >= 0 ? '+' : ''}
                {tickFmt(analytics.netChange)} ({analytics.netPct >= 0 ? '+' : ''}
                {analytics.netPct.toFixed(4)}%)
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-1">
            {recentStrip.length === 0 ? (
              <span className="text-xs font-mono text-slate-400">No ticks captured yet…</span>
            ) : (
              recentStrip.map((item, idx) => {
                const isFlat = item.tick.dir === 0;
                const dirUp = item.effDir > 0;
                const dirDn = item.effDir < 0;
                return (
                  <div
                    key={`${item.tick.id}-${idx}`}
                    title={`${fmtMsTime(item.tick.t)} · ${tickFmt(item.tick.p)} · ${
                      isFlat ? 'Flat' : item.tick.dir > 0 ? 'Up' : 'Down'
                    } · Seq #${item.seqCount}${
                      item.isQualifiedFlip ? ` · FLIP after ${item.priorRunLen}` : ''
                    }`}
                    className={`min-w-[24px] h-7 px-1 rounded flex flex-col items-center justify-center text-[10px] font-mono tabular-nums shrink-0 border ${
                      item.isQualifiedFlip
                        ? dirUp
                          ? 'bg-emerald-500/20 border-emerald-500 text-emerald-700 dark:text-emerald-300 font-bold'
                          : 'bg-rose-500/20 border-rose-500 text-rose-700 dark:text-rose-300 font-bold'
                        : isFlat
                          ? 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-400'
                          : dirUp
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                            : dirDn
                              ? 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
                              : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    <span className="leading-none">
                      {isFlat ? '=' : item.tick.dir > 0 ? '▲' : '▼'}
                      {item.seqCount > 0 ? item.seqCount : ''}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {/* Directional Composition Bar */}
          <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800">
            <span
              style={{ width: `${(analytics.rawUp / totalDirBar) * 100}%` }}
              className="bg-emerald-500 h-full"
            />
            <span
              style={{ width: `${(analytics.rawDown / totalDirBar) * 100}%` }}
              className="bg-rose-500 h-full"
            />
            <span
              style={{ width: `${(analytics.rawFlat / totalDirBar) * 100}%` }}
              className="bg-slate-400 h-full"
            />
          </div>
        </div>
      </section>

      {/* SECTION 2: TICK PRICE & SEQUENTIAL FLIP CHART + RUN-LENGTH & CONTINUATION ANALYTICS */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Interactive Tick Sequence & Flip Map */}
        <section className="xl:col-span-7 td-card p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Sequential Tick Price Trajectory & Flip Map ({sym})
              </h3>
              <p className="text-[11px] font-mono text-slate-400">
                Green = up run · Red = down run · Diamonds = qualified flips (prior streak ≥{' '}
                {minFlipStreak})
              </p>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              {analytics.annotated.length.toLocaleString()} ticks plotted
            </span>
          </div>

          <div className="relative w-full h-[260px]">
            <canvas
              ref={seqCanvasRef}
              onMouseMove={(e) => {
                const count = analytics.annotated.length;
                if (count < 2) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const x = e.clientX - rect.left - 64;
                const pw = Math.max(60, rect.width - 64 - 18);
                if (x < 0 || x > pw) {
                  setHoverIdx(null);
                  return;
                }
                const idx = Math.min(count - 1, Math.max(0, Math.round((x / pw) * (count - 1))));
                setHoverIdx(idx);
              }}
              onMouseLeave={() => setHoverIdx(null)}
              className="w-full h-full cursor-crosshair"
            />
            {hoveredTick && (
              <div className="absolute top-1 left-20 pointer-events-none px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 shadow text-[11px] font-mono tabular-nums space-y-0.5">
                <div className="text-slate-400">{fmtMsTime(hoveredTick.tick.t)} IST</div>
                <div className="flex items-center gap-3">
                  <span>Px {tickFmt(hoveredTick.tick.p)}</span>
                  <span
                    className={
                      hoveredTick.effDir > 0
                        ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        : hoveredTick.effDir < 0
                          ? 'text-rose-600 dark:text-rose-400 font-semibold'
                          : 'text-slate-400'
                    }
                  >
                    {hoveredTick.tick.dir === 0
                      ? `Flat (Seq #${hoveredTick.seqCount})`
                      : `${hoveredTick.tick.dir > 0 ? 'Up' : 'Down'} #${hoveredTick.seqCount}`}
                  </span>
                </div>
                {hoveredTick.isQualifiedFlip && (
                  <div className="text-amber-600 dark:text-amber-400 font-semibold">
                    Qualified Flip after {hoveredTick.priorRunLen} consecutive ticks
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right: Run-Length Histogram & Streak Continuation / Reversal Matrix */}
        <section className="xl:col-span-5 td-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Sequential Run-Length Analytics
              </h3>
              <p className="text-[11px] font-mono text-slate-400">
                Up vs Down run counts · Bright bars ≥ {minFlipStreak} flip threshold
              </p>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              {analytics.allRuns.length} runs
            </span>
          </div>

          <div className="w-full h-[200px]">
            <canvas ref={histCanvasRef} className="w-full h-full" />
          </div>

          {/* Continuation vs Flip Probability Table */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Streak Continuation vs Flip Probability (Live Window)
            </div>
            <table className="w-full text-[11px] font-mono tabular-nums">
              <thead className="text-slate-400 border-b border-slate-100 dark:border-slate-800">
                <tr>
                  <th className="py-1 text-left">At Streak</th>
                  <th className="py-1 text-right">Samples</th>
                  <th className="py-1 text-right text-emerald-600 dark:text-emerald-400">
                    Continue %
                  </th>
                  <th className="py-1 text-right text-rose-600 dark:text-rose-400">Flip %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {analytics.streakProbabilities.map((row) => (
                  <tr
                    key={row.k}
                    className={
                      row.k === minFlipStreak ? 'bg-blue-500/5 font-semibold' : ''
                    }
                  >
                    <td className="py-1 text-left">≥ {row.k} ticks</td>
                    <td className="py-1 text-right text-slate-500">{row.samples}</td>
                    <td className="py-1 text-right text-emerald-600 dark:text-emerald-400">
                      {row.contPct != null ? `${row.contPct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-1 text-right text-rose-600 dark:text-rose-400">
                      {row.flipPct != null ? `${row.flipPct.toFixed(1)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* SECTION 3: QUALIFIED FLIP LOG + FILTERED SEQUENTIAL TICK TAPE (ZERO WHALE ORDERS) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Qualified Flip Events Log */}
        <section className="xl:col-span-5 td-card p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Filtered Flip Events Log (Min {minFlipStreak}+ Streak)
              </h3>
              <p className="text-[11px] font-mono text-slate-400">
                Avg follow-through after flip: {analytics.avgPostFlipFollow.toFixed(1)} ticks ·
                Buy vol {usdCompact(analytics.buyUsd)} / Sell {usdCompact(analytics.sellUsd)}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto h-[340px] overflow-y-auto rounded-lg border border-slate-100 dark:border-slate-800">
            <table className="w-full text-[11px] font-mono tabular-nums">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-1.5 px-2 text-left">Time</th>
                  <th className="py-1.5 px-2 text-left">Flip</th>
                  <th className="py-1.5 px-2 text-right">Prior</th>
                  <th className="py-1.5 px-2 text-right">Prior Move</th>
                  <th className="py-1.5 px-2 text-right">Flip Px</th>
                  <th className="py-1.5 px-2 text-right">Follow</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {analytics.recentFlips.slice(0, 120).map((f) => {
                  const toUp = f.toDir > 0;
                  return (
                    <tr key={f.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-1.5 px-2 text-slate-500 whitespace-nowrap">
                        {istStamp(f.t).slice(-8)}
                      </td>
                      <td
                        className={`py-1.5 px-2 font-semibold whitespace-nowrap ${
                          toUp
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {toUp ? 'DOWN→UP' : 'UP→DOWN'}
                      </td>
                      <td className="py-1.5 px-2 text-right font-semibold whitespace-nowrap">
                        {f.priorRunLen} {f.fromDir > 0 ? 'U' : 'D'}
                      </td>
                      <td
                        className={`py-1.5 px-2 text-right whitespace-nowrap ${
                          f.priorMovePx >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {f.priorMovePx >= 0 ? '+' : ''}
                        {tickFmt(f.priorMovePx)}
                      </td>
                      <td className="py-1.5 px-2 text-right whitespace-nowrap">
                        {tickFmt(f.price)}
                      </td>
                      <td className="py-1.5 px-2 text-right whitespace-nowrap">
                        {f.nextRunLen} {toUp ? 'U' : 'D'}
                        {f.isOngoingNext ? '*' : ''}
                      </td>
                    </tr>
                  );
                })}
                {!analytics.recentFlips.length && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400 font-sans">
                      No flips reached {minFlipStreak}+ prior ticks under the current flat & side
                      filters yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right: Annotated Sequential Tick Tape */}
        <section className="xl:col-span-7 td-card p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Live Sequential Tick Tape ({sym})
              </h3>
              <p className="text-[11px] font-mono text-slate-400">
                Showing {analytics.filteredTape.length} of {analytics.annotated.length} ticks ·
                Total qty {tickFmt(analytics.totalQty)}
              </p>
            </div>

            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
              {(
                [
                  ['all', 'All'],
                  ['directional', 'Non-Flat'],
                  ['flips', `Flips ≥${minFlipStreak}`],
                  ['up', 'Up'],
                  ['down', 'Down'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTapeFilter(id)}
                  className={`px-2 py-1 rounded font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                    tapeFilter === id
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto h-[340px] overflow-y-auto rounded-lg border border-slate-100 dark:border-slate-800">
            <table className="w-full text-xs font-mono tabular-nums">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-1.5 px-2 text-left">Time (IST)</th>
                  <th className="py-1.5 px-2 text-right">Price</th>
                  <th className="py-1.5 px-2 text-center">Tick</th>
                  <th className="py-1.5 px-2 text-center">Seq #</th>
                  <th className="py-1.5 px-2 text-right">Delta</th>
                  <th className="py-1.5 px-2 text-right">Qty</th>
                  <th className="py-1.5 px-2 text-right">Side</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {analytics.filteredTape.map((row, idx) => {
                  const x = row.tick;
                  const dirTxt = x.dir > 0 ? 'Up' : x.dir < 0 ? 'Down' : 'Flat';
                  return (
                    <tr
                      key={`${x.id}-${x.t}-${idx}`}
                      className={
                        row.isQualifiedFlip
                          ? 'bg-amber-500/5 hover:bg-amber-500/10'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                      }
                    >
                      <td className="py-1 px-2 text-slate-500 whitespace-nowrap">
                        {fmtMsTime(x.t)}
                      </td>
                      <td className="py-1 px-2 text-right whitespace-nowrap">{tickFmt(x.p)}</td>
                      <td
                        className={`py-1 px-2 text-center font-semibold whitespace-nowrap ${
                          x.dir > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : x.dir < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {dirTxt}
                      </td>
                      <td
                        className={`py-1 px-2 text-center whitespace-nowrap ${
                          row.isQualifiedFlip
                            ? 'text-amber-600 dark:text-amber-400 font-bold'
                            : row.effDir > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : row.effDir < 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-400'
                        }`}
                      >
                        {row.isQualifiedFlip
                          ? `FLIP ${row.effDir > 0 ? '▲' : '▼'} (after ${row.priorRunLen})`
                          : row.seqCount > 0
                            ? `${row.effDir > 0 ? 'U' : 'D'} #${row.seqCount}${
                                x.dir === 0 ? ' =' : ''
                              }`
                            : 'Break ='}
                      </td>
                      <td className="py-1 px-2 text-right whitespace-nowrap">
                        {x.delta ? `${x.delta > 0 ? '+' : ''}${tickFmt(x.delta)}` : '—'}
                      </td>
                      <td className="py-1 px-2 text-right whitespace-nowrap">{tickFmt(x.q)}</td>
                      <td
                        className={`py-1 px-2 text-right font-semibold whitespace-nowrap ${
                          x.buy
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {x.buy ? 'Buy' : 'Sell'}
                      </td>
                    </tr>
                  );
                })}
                {!analytics.filteredTape.length && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400 font-sans">
                      {src !== 'bn'
                        ? 'No live trade feed for this data source.'
                        : 'No trades match the active tick/flip filter in this window yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
