import { Candle, ExtraStats, MajorLevelAnalysisResult } from '../types';
import { clamp, fp } from './format';

export type KeyLevelKind = 'res' | 'sup' | 'bo_up' | 'bo_dn' | 'res_bo' | 'sup_bo';

export interface ChartKeyLevel {
  kind: KeyLevelKind;
  price: number;
  touches?: number;
  breakoutProbPct?: number;
  triggered?: boolean;
  label: string;
  compactLabel: string;
}

function rgbaHex(hex: string, alpha: number): string {
  let c = hex.trim();
  if (!c.startsWith('#')) return c;
  if (c.length === 4) {
    c = '#' + [...c.slice(1)].map((x) => x + x).join('');
  }
  const n = parseInt(c.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function estimateAtr14(candles: Candle[]): number {
  const n = candles.length;
  if (n < 2) return 0;
  const start = Math.max(1, n - 14);
  let sum = 0;
  for (let i = start; i < n; i++) {
    const c = candles[i];
    const pc = candles[i - 1].c;
    sum += Math.max(c.h - c.l, Math.abs(c.h - pc), Math.abs(c.l - pc));
  }
  return sum / Math.max(1, n - start);
}

function findFractalSR(
  candles: Candle[],
  lastPrice: number
): { above: { p: number; touch: number }[]; below: { p: number; touch: number }[] } {
  const n = candles.length;
  if (n < 12) return { above: [], below: [] };
  const W = candles.slice(-Math.min(n, 250));
  const m = W.length;
  const K = 3;
  const piv: number[] = [];
  for (let i = K; i < m - K; i++) {
    let hi = true;
    let lo = true;
    for (let j = i - K; j <= i + K; j++) {
      if (j === i) continue;
      if (W[j].h >= W[i].h) hi = false;
      if (W[j].l <= W[i].l) lo = false;
      if (!hi && !lo) break;
    }
    if (hi) piv.push(W[i].h);
    if (lo) piv.push(W[i].l);
  }
  const tol = lastPrice * 0.004;
  const clustered: { p: number; touch: number }[] = [];
  for (const p of piv.sort((a, b) => a - b)) {
    const hit = clustered.find((z) => Math.abs(z.p - p) <= tol);
    if (hit) {
      hit.touch++;
      hit.p = (hit.p * (hit.touch - 1) + p) / hit.touch;
    } else {
      clustered.push({ p, touch: 1 });
    }
  }
  return {
    above: clustered.filter((z) => z.p > lastPrice).sort((a, b) => a.p - b.p),
    below: clustered.filter((z) => z.p <= lastPrice).sort((a, b) => b.p - a.p),
  };
}

function findConsolidationBreakoutLevels(
  candles: Candle[],
  atr: number
): { up: { price: number; touches: number; triggered: boolean } | null; dn: { price: number; touches: number; triggered: boolean } | null } {
  const n = candles.length;
  if (n < 18) return { up: null, dn: null };

  const endIdx = n - 2; // exclude latest 2 forming/confirming bars
  const last = candles[n - 1];
  const prev = candles[n - 2];
  const ref = prev.c || last.c || 1;
  const tol = Math.max(atr * 0.42, ref * 0.0025);

  // Recent 30-bar prior swing ceiling & floor + multi-touch test across last 90 bars
  const lookStart = Math.max(0, endIdx - 32);
  let ceiling = -Infinity;
  let floor = Infinity;
  for (let i = lookStart; i < endIdx; i++) {
    if (candles[i].h > ceiling) ceiling = candles[i].h;
    if (candles[i].l < floor) floor = candles[i].l;
  }

  let upTouches = 0;
  let dnTouches = 0;
  let lastUp = -10;
  let lastDn = -10;
  const histStart = Math.max(0, endIdx - 100);
  for (let i = histStart; i < endIdx; i++) {
    if (
      candles[i].h >= ceiling - tol * 0.8 &&
      candles[i].h <= ceiling + tol * 0.65 &&
      candles[i].c <= ceiling + tol * 0.25 &&
      i - lastUp >= 2
    ) {
      upTouches++;
      lastUp = i;
    }
    if (
      candles[i].l <= floor + tol * 0.8 &&
      candles[i].l >= floor - tol * 0.65 &&
      candles[i].c >= floor - tol * 0.25 &&
      i - lastDn >= 2
    ) {
      dnTouches++;
      lastDn = i;
    }
  }

  const upTriggered =
    Number.isFinite(ceiling) &&
    (last.c > ceiling || (prev.c > ceiling && prev.l <= ceiling + tol * 0.5));
  const dnTriggered =
    Number.isFinite(floor) &&
    (last.c < floor || (prev.c < floor && prev.h >= floor - tol * 0.5));

  return {
    up: Number.isFinite(ceiling) ? { price: ceiling, touches: Math.max(1, upTouches), triggered: upTriggered } : null,
    dn: Number.isFinite(floor) ? { price: floor, touches: Math.max(1, dnTouches), triggered: dnTriggered } : null,
  };
}

function fmtDistPct(price: number, lastPrice: number): string {
  if (!lastPrice || !Number.isFinite(price)) return '';
  const pct = ((price - lastPrice) / lastPrice) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

export function computeChartKeyLevels(params: {
  candles: Candle[];
  extraStats?: ExtraStats | null;
  majorLevels?: MajorLevelAnalysisResult | null;
}): ChartKeyLevel[] {
  const { candles, extraStats, majorLevels } = params;
  const n = candles.length;
  if (n < 12) return [];

  const lastPrice = candles[n - 1].c;
  if (!Number.isFinite(lastPrice) || lastPrice <= 0) return [];

  const atr = majorLevels?.atr14 || extraStats?.atr14 || estimateAtr14(candles);
  const mergeTol = Math.max(atr * 0.28, lastPrice * 0.0018);

  const sr =
    extraStats && (extraStats.above.length || extraStats.below.length)
      ? { above: extraStats.above, below: extraStats.below }
      : findFractalSR(candles, lastPrice);

  const nextRes = sr.above[0] ?? null;
  const nextSup = sr.below[0] ?? null;

  // Pick strongest upside & downside breakout levels (prefer MajorLevel untouched breakout, fallback to structural consolidation breakout)
  const majorResBreakouts = (majorLevels?.levels || [])
    .filter((lv) => lv.side === 'res' && lv.price > lastPrice * 0.996)
    .sort((a, b) => {
      const sA =
        (a.liqState === 'untouched_breakout' ? 50 : 0) +
        (a.trendAligned ? 15 : 0) +
        a.breakoutProbPct -
        Math.abs(a.distPct) * 2;
      const sB =
        (b.liqState === 'untouched_breakout' ? 50 : 0) +
        (b.trendAligned ? 15 : 0) +
        b.breakoutProbPct -
        Math.abs(b.distPct) * 2;
      return sB - sA;
    });

  const majorSupBreakouts = (majorLevels?.levels || [])
    .filter((lv) => lv.side === 'sup' && lv.price < lastPrice * 1.004)
    .sort((a, b) => {
      const sA =
        (a.liqState === 'untouched_breakout' ? 50 : 0) +
        (a.trendAligned ? 15 : 0) +
        a.breakoutProbPct -
        Math.abs(a.distPct) * 2;
      const sB =
        (b.liqState === 'untouched_breakout' ? 50 : 0) +
        (b.trendAligned ? 15 : 0) +
        b.breakoutProbPct -
        Math.abs(b.distPct) * 2;
      return sB - sA;
    });

  const consBo = findConsolidationBreakoutLevels(candles, atr);

  const bestUpMajor = majorResBreakouts[0] || null;
  const bestDnMajor = majorSupBreakouts[0] || null;

  const boUpPrice =
    consBo.up && consBo.up.triggered
      ? consBo.up.price
      : bestUpMajor
        ? bestUpMajor.price
        : consBo.up?.price ?? null;
  const boUpProb = bestUpMajor && !consBo.up?.triggered ? bestUpMajor.breakoutProbPct : undefined;
  const boUpTriggered = Boolean(consBo.up?.triggered);

  const boDnPrice =
    consBo.dn && consBo.dn.triggered
      ? consBo.dn.price
      : bestDnMajor
        ? bestDnMajor.price
        : consBo.dn?.price ?? null;
  const boDnProb = bestDnMajor && !consBo.dn?.triggered ? bestDnMajor.breakoutProbPct : undefined;
  const boDnTriggered = Boolean(consBo.dn?.triggered);

  const out: ChartKeyLevel[] = [];

  // Upside: Next Resistance & Upside Breakout (merge if within mergeTol)
  const upSame = nextRes && boUpPrice != null && Math.abs(nextRes.p - boUpPrice) <= mergeTol;
  if (upSame && nextRes) {
    const pct = fmtDistPct(nextRes.p, lastPrice);
    const probTxt = boUpProb != null ? ` · ${boUpProb}%` : '';
    const trigTxt = boUpTriggered ? ' LIVE' : '';
    out.push({
      kind: 'res_bo',
      price: nextRes.p,
      touches: nextRes.touch,
      breakoutProbPct: boUpProb,
      triggered: boUpTriggered,
      label: `NEXT R / BO ▲${trigTxt} ${fp(nextRes.p)} (${pct}${probTxt})`,
      compactLabel: `R/BO▲ ${fp(nextRes.p)}`,
    });
  } else {
    if (nextRes) {
      const pct = fmtDistPct(nextRes.p, lastPrice);
      const tStr = nextRes.touch > 1 ? ` ×${nextRes.touch}` : '';
      out.push({
        kind: 'res',
        price: nextRes.p,
        touches: nextRes.touch,
        label: `NEXT R${tStr} ${fp(nextRes.p)} (${pct})`,
        compactLabel: `R ${fp(nextRes.p)}`,
      });
    }
    if (boUpPrice != null) {
      const pct = fmtDistPct(boUpPrice, lastPrice);
      const probTxt = boUpProb != null ? ` · ${boUpProb}%` : '';
      const trigTxt = boUpTriggered ? ' LIVE' : '';
      out.push({
        kind: 'bo_up',
        price: boUpPrice,
        breakoutProbPct: boUpProb,
        triggered: boUpTriggered,
        label: `BO ▲${trigTxt} ${fp(boUpPrice)} (${pct}${probTxt})`,
        compactLabel: `BO▲ ${fp(boUpPrice)}`,
      });
    }
  }

  // Downside: Next Support & Downside Breakout/Breakdown (merge if within mergeTol)
  const dnSame = nextSup && boDnPrice != null && Math.abs(nextSup.p - boDnPrice) <= mergeTol;
  if (dnSame && nextSup) {
    const pct = fmtDistPct(nextSup.p, lastPrice);
    const probTxt = boDnProb != null ? ` · ${boDnProb}%` : '';
    const trigTxt = boDnTriggered ? ' LIVE' : '';
    out.push({
      kind: 'sup_bo',
      price: nextSup.p,
      touches: nextSup.touch,
      breakoutProbPct: boDnProb,
      triggered: boDnTriggered,
      label: `NEXT S / BO ▼${trigTxt} ${fp(nextSup.p)} (${pct}${probTxt})`,
      compactLabel: `S/BO▼ ${fp(nextSup.p)}`,
    });
  } else {
    if (nextSup) {
      const pct = fmtDistPct(nextSup.p, lastPrice);
      const tStr = nextSup.touch > 1 ? ` ×${nextSup.touch}` : '';
      out.push({
        kind: 'sup',
        price: nextSup.p,
        touches: nextSup.touch,
        label: `NEXT S${tStr} ${fp(nextSup.p)} (${pct})`,
        compactLabel: `S ${fp(nextSup.p)}`,
      });
    }
    if (boDnPrice != null) {
      const pct = fmtDistPct(boDnPrice, lastPrice);
      const probTxt = boDnProb != null ? ` · ${boDnProb}%` : '';
      const trigTxt = boDnTriggered ? ' LIVE' : '';
      out.push({
        kind: 'bo_dn',
        price: boDnPrice,
        breakoutProbPct: boDnProb,
        triggered: boDnTriggered,
        label: `BO ▼${trigTxt} ${fp(boDnPrice)} (${pct}${probTxt})`,
        compactLabel: `BO▼ ${fp(boDnPrice)}`,
      });
    }
  }

  return out;
}

export interface DrawKeyLevelsOverlayParams {
  ctx: CanvasRenderingContext2D;
  levels: ChartKeyLevel[];
  yOfPrice: (price: number) => number;
  plotLeftX: number;
  plotRightX: number;
  plotTopY: number;
  plotHeight: number;
  theme: 'slate' | 'paper';
  bgColor: string;
  upColor: string;
  downColor: string;
  compact?: boolean;
  skipPlainSR?: boolean;
  avoidBoxes?: { y0: number; y1: number }[];
}

export function drawKeyLevelsOverlay({
  ctx,
  levels,
  yOfPrice,
  plotLeftX,
  plotRightX,
  plotTopY,
  plotHeight,
  theme,
  bgColor,
  upColor,
  downColor,
  compact = false,
  skipPlainSR = false,
  avoidBoxes,
}: DrawKeyLevelsOverlayParams): void {
  if (!levels.length || plotRightX - plotLeftX < 60) return;

  const boUpCol = theme === 'slate' ? '#f59e0b' : '#d97706';
  const boDnCol = theme === 'slate' ? '#a855f7' : '#7c3aed';
  const placedBoxes: { y0: number; y1: number }[] = avoidBoxes ? [...avoidBoxes] : [];

  ctx.save();
  ctx.font = compact
    ? '700 9px "JetBrains Mono", monospace'
    : '600 10px "JetBrains Mono", monospace';

  for (const lv of levels) {
    if (skipPlainSR && (lv.kind === 'res' || lv.kind === 'sup')) continue;
    const yRaw = yOfPrice(lv.price);
    if (!Number.isFinite(yRaw) || yRaw < plotTopY + 2 || yRaw > plotTopY + plotHeight - 2) continue;

    const yLine = Math.round(yRaw) + 0.5;
    const isBreakout =
      lv.kind === 'bo_up' || lv.kind === 'bo_dn' || lv.kind === 'res_bo' || lv.kind === 'sup_bo';
    const col =
      lv.kind === 'res'
        ? downColor
        : lv.kind === 'sup'
          ? upColor
          : lv.kind === 'bo_up' || lv.kind === 'res_bo'
            ? boUpCol
            : boDnCol;

    // Horizontal level line spanning the chart plot
    ctx.globalAlpha = isBreakout ? (lv.triggered ? 0.92 : 0.78) : 0.68;
    ctx.strokeStyle = col;
    ctx.lineWidth = isBreakout ? (compact ? 1.3 : 1.65) : compact ? 1.05 : 1.25;
    ctx.setLineDash(isBreakout ? (lv.triggered ? [] : [7, 4]) : [5, 4]);
    ctx.beginPath();
    ctx.moveTo(0, yLine);
    ctx.lineTo(plotRightX, yLine);
    ctx.stroke();
    ctx.setLineDash([]);

    // Left-edge compact label tag aligned next to the inside-left price axis with vertical collision avoidance
    const text = compact ? lv.compactLabel : lv.label;
    const tw = Math.ceil(ctx.measureText(text).width + (compact ? 8 : 12));
    const bh = compact ? 14 : 16;
    const bx = Math.min(plotLeftX, Math.max(4, plotRightX - tw - 4));
    const minY = plotTopY + 3;
    const maxY = Math.max(minY, plotTopY + plotHeight - bh - 3);
    const baseBy = clamp(yRaw - bh / 2, minY, maxY);
    const step = bh + 3;
    const preferDir = lv.kind === 'res' || lv.kind === 'bo_up' || lv.kind === 'res_bo' ? -1 : 1;
    const hits = (candY: number) =>
      placedBoxes.some((b) => !(candY + bh + 2 < b.y0 || candY - 2 > b.y1));

    let by = baseBy;
    if (hits(by)) {
      let found = false;
      for (let k = 1; k <= 8 && !found; k++) {
        for (const dir of [preferDir, -preferDir]) {
          const cand = clamp(baseBy + dir * k * step, minY, maxY);
          if (!hits(cand)) {
            by = cand;
            found = true;
            break;
          }
        }
      }
      if (!found) {
        by = clamp(baseBy + preferDir * step, minY, maxY);
      }
    }
    placedBoxes.push({ y0: by, y1: by + bh });

    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, tw, bh, 3);
    ctx.fillStyle = rgbaHex(bgColor, 0.92);
    ctx.fill();
    ctx.strokeStyle = rgbaHex(col, isBreakout ? 0.9 : 0.72);
    ctx.lineWidth = isBreakout ? 1.15 : 1;
    ctx.stroke();

    ctx.fillStyle = col;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + tw / 2, by + bh / 2 + 0.5);
  }

  ctx.restore();
}
