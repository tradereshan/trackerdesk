import { Candle, ExtraStats, MajorLevelAnalysisResult } from '../types';
import { AxisLevelBadge } from './chartAxis';
import { clamp, fp } from './format';

export type KeyLevelKind =
  | 'res'
  | 'sup'
  | 'bo_up'
  | 'bo_dn'
  | 'bo_up_1'
  | 'bo_up_2'
  | 'bo_dn_1'
  | 'bo_dn_2'
  | 'res_bo'
  | 'sup_bo';

export interface ChartKeyLevel {
  kind: KeyLevelKind;
  price: number;
  touches?: number;
  breakoutProbPct?: number;
  triggered?: boolean;
  label: string;
  compactLabel: string;
  levelIndex?: 1 | 2;
}

export function keyLevelsToAxisBadges(
  levels: ChartKeyLevel[],
  theme?: string,
  upColor = '#22c55e',
  downColor = '#ef4444'
): AxisLevelBadge[] {
  const boUp1Col = theme === 'slate' ? '#f59e0b' : '#d97706';
  const boUp2Col = theme === 'slate' ? '#fbbf24' : '#b45309';
  const boDn1Col = theme === 'slate' ? '#a855f7' : '#7c3aed';
  const boDn2Col = theme === 'slate' ? '#c084fc' : '#9333ea';

  return levels.map((lv) => {
    const isLevel2 = lv.levelIndex === 2 || lv.kind === 'bo_up_2' || lv.kind === 'bo_dn_2';
    const col =
      lv.kind === 'res'
        ? downColor
        : lv.kind === 'sup'
          ? upColor
          : lv.kind === 'bo_up_2' || (lv.kind === 'bo_up' && isLevel2)
            ? boUp2Col
            : lv.kind === 'bo_dn_2' || (lv.kind === 'bo_dn' && isLevel2)
              ? boDn2Col
              : lv.kind === 'bo_up_1' || lv.kind === 'bo_up' || lv.kind === 'res_bo'
                ? boUp1Col
                : boDn1Col;

    const tag =
      lv.kind === 'bo_up_1'
        ? 'BO1▲'
        : lv.kind === 'bo_up_2'
          ? 'BO2▲'
          : lv.kind === 'bo_dn_1'
            ? 'BO1▼'
            : lv.kind === 'bo_dn_2'
              ? 'BO2▼'
              : lv.kind === 'res_bo'
                ? 'R/BO1▲'
                : lv.kind === 'sup_bo'
                  ? 'S/BO1▼'
                  : lv.kind === 'res'
                    ? 'R'
                    : 'S';

    return {
      price: lv.price,
      color: col,
      tag,
      label: lv.compactLabel,
    };
  });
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

export interface BreakoutTargetLevel {
  price: number;
  touches: number;
  triggered: boolean;
}

function findConsolidationBreakoutLevels(
  candles: Candle[],
  atr: number
): {
  up1: BreakoutTargetLevel | null;
  up2: BreakoutTargetLevel | null;
  dn1: BreakoutTargetLevel | null;
  dn2: BreakoutTargetLevel | null;
} {
  const n = candles.length;
  if (n < 18) return { up1: null, up2: null, dn1: null, dn2: null };

  const endIdx = n - 2; // exclude latest 2 forming/confirming bars
  const last = candles[n - 1];
  const prev = candles[n - 2];
  const ref = prev.c || last.c || 1;
  const tol = Math.max(atr * 0.42, ref * 0.0025);

  // Level 1: Recent 32-bar consolidation ceiling & floor
  const lookStart1 = Math.max(0, endIdx - 32);
  let ceiling1 = -Infinity;
  let floor1 = Infinity;
  for (let i = lookStart1; i < endIdx; i++) {
    if (candles[i].h > ceiling1) ceiling1 = candles[i].h;
    if (candles[i].l < floor1) floor1 = candles[i].l;
  }

  // Level 2: Broader 120-bar window for secondary ceiling & floor
  const lookStart2 = Math.max(0, endIdx - 120);
  let ceiling2 = -Infinity;
  let floor2 = Infinity;

  const higherPeaks: number[] = [];
  const lowerTroughs: number[] = [];
  for (let i = lookStart2; i < endIdx; i++) {
    if (candles[i].h > ceiling1 + tol * 1.1) higherPeaks.push(candles[i].h);
    if (candles[i].l < floor1 - tol * 1.1) lowerTroughs.push(candles[i].l);
  }

  if (higherPeaks.length > 0) {
    higherPeaks.sort((a, b) => a - b);
    ceiling2 = higherPeaks[Math.min(2, Math.floor(higherPeaks.length / 2))];
    ceiling2 = Math.max(ceiling2, ceiling1 + Math.max(atr * 1.25, ceiling1 * 0.008));
  } else if (Number.isFinite(ceiling1)) {
    ceiling2 = ceiling1 + Math.max(atr * 1.618, ceiling1 * 0.016);
  }

  if (lowerTroughs.length > 0) {
    lowerTroughs.sort((a, b) => b - a);
    floor2 = lowerTroughs[Math.min(2, Math.floor(lowerTroughs.length / 2))];
    floor2 = Math.min(floor2, floor1 - Math.max(atr * 1.25, floor1 * 0.008));
  } else if (Number.isFinite(floor1)) {
    floor2 = Math.max(floor1 * 0.05, floor1 - Math.max(atr * 1.618, floor1 * 0.016));
  }

  // Multi-touch tests across last 100 bars
  let up1Touches = 0;
  let up2Touches = 0;
  let dn1Touches = 0;
  let dn2Touches = 0;
  let lastUp1 = -10;
  let lastUp2 = -10;
  let lastDn1 = -10;
  let lastDn2 = -10;
  const histStart = Math.max(0, endIdx - 100);

  for (let i = histStart; i < endIdx; i++) {
    const c = candles[i];
    if (
      c.h >= ceiling1 - tol * 0.8 &&
      c.h <= ceiling1 + tol * 0.65 &&
      c.c <= ceiling1 + tol * 0.25 &&
      i - lastUp1 >= 2
    ) {
      up1Touches++;
      lastUp1 = i;
    }
    if (
      Number.isFinite(ceiling2) &&
      c.h >= ceiling2 - tol * 0.8 &&
      c.h <= ceiling2 + tol * 0.65 &&
      c.c <= ceiling2 + tol * 0.25 &&
      i - lastUp2 >= 2
    ) {
      up2Touches++;
      lastUp2 = i;
    }
    if (
      c.l <= floor1 + tol * 0.8 &&
      c.l >= floor1 - tol * 0.65 &&
      c.c >= floor1 - tol * 0.25 &&
      i - lastDn1 >= 2
    ) {
      dn1Touches++;
      lastDn1 = i;
    }
    if (
      Number.isFinite(floor2) &&
      c.l <= floor2 + tol * 0.8 &&
      c.l >= floor2 - tol * 0.65 &&
      c.c >= floor2 - tol * 0.25 &&
      i - lastDn2 >= 2
    ) {
      dn2Touches++;
      lastDn2 = i;
    }
  }

  const up1Triggered =
    Number.isFinite(ceiling1) &&
    (last.c > ceiling1 || (prev.c > ceiling1 && prev.l <= ceiling1 + tol * 0.5));
  const up2Triggered =
    Number.isFinite(ceiling2) &&
    (last.c > ceiling2 || (prev.c > ceiling2 && prev.l <= ceiling2 + tol * 0.5));
  const dn1Triggered =
    Number.isFinite(floor1) &&
    (last.c < floor1 || (prev.c < floor1 && prev.h >= floor1 - tol * 0.5));
  const dn2Triggered =
    Number.isFinite(floor2) &&
    (last.c < floor2 || (prev.c < floor2 && prev.h >= floor2 - tol * 0.5));

  return {
    up1: Number.isFinite(ceiling1) ? { price: ceiling1, touches: Math.max(1, up1Touches), triggered: up1Triggered } : null,
    up2: Number.isFinite(ceiling2) ? { price: ceiling2, touches: Math.max(1, up2Touches), triggered: up2Triggered } : null,
    dn1: Number.isFinite(floor1) ? { price: floor1, touches: Math.max(1, dn1Touches), triggered: dn1Triggered } : null,
    dn2: Number.isFinite(floor2) ? { price: floor2, touches: Math.max(1, dn2Touches), triggered: dn2Triggered } : null,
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

  // Pick strongest upside & downside breakout levels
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

  // Level 1 Up
  const boUpPrice1 =
    consBo.up1 && consBo.up1.triggered
      ? consBo.up1.price
      : majorResBreakouts[0]
        ? majorResBreakouts[0].price
        : consBo.up1?.price ?? null;
  const boUpProb1 = majorResBreakouts[0] && !consBo.up1?.triggered ? majorResBreakouts[0].breakoutProbPct : undefined;
  const boUpTriggered1 = Boolean(consBo.up1?.triggered || (boUpPrice1 != null && lastPrice >= boUpPrice1));

  // Level 2 Up: higher than boUpPrice1 by at least mergeTol * 1.4
  let boUpPrice2: number | null = null;
  let boUpProb2: number | undefined = undefined;
  let boUpTriggered2 = false;

  if (boUpPrice1 != null) {
    const nextMajorRes = majorResBreakouts.find((lv) => lv.price > boUpPrice1! + mergeTol * 1.4);
    if (nextMajorRes) {
      boUpPrice2 = nextMajorRes.price;
      boUpProb2 = nextMajorRes.breakoutProbPct;
    } else if (consBo.up2 && consBo.up2.price > boUpPrice1 + mergeTol * 1.4) {
      boUpPrice2 = consBo.up2.price;
    } else {
      const higherSr = sr.above.find((z) => z.p > boUpPrice1! + mergeTol * 1.4);
      if (higherSr) {
        boUpPrice2 = higherSr.p;
      } else {
        boUpPrice2 = boUpPrice1 + Math.max(atr * 1.618, boUpPrice1 * 0.018);
      }
    }
    boUpTriggered2 = Boolean(boUpPrice2 != null && lastPrice >= boUpPrice2);
  }

  // Level 1 Down
  const boDnPrice1 =
    consBo.dn1 && consBo.dn1.triggered
      ? consBo.dn1.price
      : majorSupBreakouts[0]
        ? majorSupBreakouts[0].price
        : consBo.dn1?.price ?? null;
  const boDnProb1 = majorSupBreakouts[0] && !consBo.dn1?.triggered ? majorSupBreakouts[0].breakoutProbPct : undefined;
  const boDnTriggered1 = Boolean(consBo.dn1?.triggered || (boDnPrice1 != null && lastPrice <= boDnPrice1));

  // Level 2 Down: lower than boDnPrice1 by at least mergeTol * 1.4
  let boDnPrice2: number | null = null;
  let boDnProb2: number | undefined = undefined;
  let boDnTriggered2 = false;

  if (boDnPrice1 != null) {
    const nextMajorSup = majorSupBreakouts.find((lv) => lv.price < boDnPrice1! - mergeTol * 1.4);
    if (nextMajorSup) {
      boDnPrice2 = nextMajorSup.price;
      boDnProb2 = nextMajorSup.breakoutProbPct;
    } else if (consBo.dn2 && consBo.dn2.price < boDnPrice1 - mergeTol * 1.4) {
      boDnPrice2 = consBo.dn2.price;
    } else {
      const lowerSr = sr.below.find((z) => z.p < boDnPrice1! - mergeTol * 1.4);
      if (lowerSr) {
        boDnPrice2 = lowerSr.p;
      } else {
        boDnPrice2 = Math.max(boDnPrice1 * 0.05, boDnPrice1 - Math.max(atr * 1.618, boDnPrice1 * 0.018));
      }
    }
    boDnTriggered2 = Boolean(boDnPrice2 != null && lastPrice <= boDnPrice2);
  }

  const out: ChartKeyLevel[] = [];

  // Upside: Next Resistance & Level 1 Breakout (merge if within mergeTol)
  const upSame = nextRes && boUpPrice1 != null && Math.abs(nextRes.p - boUpPrice1) <= mergeTol;
  if (upSame && nextRes) {
    const pct = fmtDistPct(nextRes.p, lastPrice);
    const probTxt = boUpProb1 != null ? ` · ${boUpProb1}%` : '';
    const trigTxt = boUpTriggered1 ? ' LIVE' : '';
    out.push({
      kind: 'res_bo',
      price: nextRes.p,
      touches: nextRes.touch,
      breakoutProbPct: boUpProb1,
      triggered: boUpTriggered1,
      label: `NEXT R / BO1 ▲${trigTxt} ${fp(nextRes.p)} (${pct}${probTxt})`,
      compactLabel: boUpTriggered1 ? `R/BO1▲ LIVE` : `R/BO1▲ ${fp(nextRes.p)}`,
      levelIndex: 1,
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
    if (boUpPrice1 != null) {
      const pct = fmtDistPct(boUpPrice1, lastPrice);
      const probTxt = boUpProb1 != null ? ` · ${boUpProb1}%` : '';
      const trigTxt = boUpTriggered1 ? ' LIVE' : '';
      out.push({
        kind: 'bo_up_1',
        price: boUpPrice1,
        touches: consBo.up1?.touches,
        breakoutProbPct: boUpProb1,
        triggered: boUpTriggered1,
        label: `BO1 ▲${trigTxt} ${fp(boUpPrice1)} (${pct}${probTxt})`,
        compactLabel: boUpTriggered1 ? `BO1▲ LIVE` : `BO1▲ ${fp(boUpPrice1)}`,
        levelIndex: 1,
      });
    }
  }

  // Upside: Level 2 Breakout
  if (boUpPrice2 != null && (!boUpPrice1 || boUpPrice2 > boUpPrice1 + mergeTol * 0.8)) {
    const pct = fmtDistPct(boUpPrice2, lastPrice);
    const probTxt = boUpProb2 != null ? ` · ${boUpProb2}%` : '';
    const trigTxt = boUpTriggered2 ? ' LIVE' : '';
    out.push({
      kind: 'bo_up_2',
      price: boUpPrice2,
      touches: consBo.up2?.touches,
      breakoutProbPct: boUpProb2,
      triggered: boUpTriggered2,
      label: `BO2 ▲${trigTxt} ${fp(boUpPrice2)} (${pct}${probTxt})`,
      compactLabel: boUpTriggered2 ? `BO2▲ LIVE` : `BO2▲ ${fp(boUpPrice2)}`,
      levelIndex: 2,
    });
  }

  // Downside: Next Support & Level 1 Breakdown (merge if within mergeTol)
  const dnSame = nextSup && boDnPrice1 != null && Math.abs(nextSup.p - boDnPrice1) <= mergeTol;
  if (dnSame && nextSup) {
    const pct = fmtDistPct(nextSup.p, lastPrice);
    const probTxt = boDnProb1 != null ? ` · ${boDnProb1}%` : '';
    const trigTxt = boDnTriggered1 ? ' LIVE' : '';
    out.push({
      kind: 'sup_bo',
      price: nextSup.p,
      touches: nextSup.touch,
      breakoutProbPct: boDnProb1,
      triggered: boDnTriggered1,
      label: `NEXT S / BO1 ▼${trigTxt} ${fp(nextSup.p)} (${pct}${probTxt})`,
      compactLabel: boDnTriggered1 ? `S/BO1▼ LIVE` : `S/BO1▼ ${fp(nextSup.p)}`,
      levelIndex: 1,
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
    if (boDnPrice1 != null) {
      const pct = fmtDistPct(boDnPrice1, lastPrice);
      const probTxt = boDnProb1 != null ? ` · ${boDnProb1}%` : '';
      const trigTxt = boDnTriggered1 ? ' LIVE' : '';
      out.push({
        kind: 'bo_dn_1',
        price: boDnPrice1,
        touches: consBo.dn1?.touches,
        breakoutProbPct: boDnProb1,
        triggered: boDnTriggered1,
        label: `BO1 ▼${trigTxt} ${fp(boDnPrice1)} (${pct}${probTxt})`,
        compactLabel: boDnTriggered1 ? `BO1▼ LIVE` : `BO1▼ ${fp(boDnPrice1)}`,
        levelIndex: 1,
      });
    }
  }

  // Downside: Level 2 Breakdown
  if (boDnPrice2 != null && (!boDnPrice1 || boDnPrice2 < boDnPrice1 - mergeTol * 0.8)) {
    const pct = fmtDistPct(boDnPrice2, lastPrice);
    const probTxt = boDnProb2 != null ? ` · ${boDnProb2}%` : '';
    const trigTxt = boDnTriggered2 ? ' LIVE' : '';
    out.push({
      kind: 'bo_dn_2',
      price: boDnPrice2,
      touches: consBo.dn2?.touches,
      breakoutProbPct: boDnProb2,
      triggered: boDnTriggered2,
      label: `BO2 ▼${trigTxt} ${fp(boDnPrice2)} (${pct}${probTxt})`,
      compactLabel: boDnTriggered2 ? `BO2▼ LIVE` : `BO2▼ ${fp(boDnPrice2)}`,
      levelIndex: 2,
    });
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
  drawBadges?: boolean;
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
  drawBadges = true,
}: DrawKeyLevelsOverlayParams): void {
  if (!levels.length || plotRightX - plotLeftX < 60) return;

  const boUp1Col = theme === 'slate' ? '#f59e0b' : '#d97706';
  const boUp2Col = theme === 'slate' ? '#fbbf24' : '#b45309';
  const boDn1Col = theme === 'slate' ? '#a855f7' : '#7c3aed';
  const boDn2Col = theme === 'slate' ? '#c084fc' : '#9333ea';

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
      lv.kind === 'bo_up' ||
      lv.kind === 'bo_dn' ||
      lv.kind === 'bo_up_1' ||
      lv.kind === 'bo_up_2' ||
      lv.kind === 'bo_dn_1' ||
      lv.kind === 'bo_dn_2' ||
      lv.kind === 'res_bo' ||
      lv.kind === 'sup_bo';

    const isLevel2 = lv.levelIndex === 2 || lv.kind === 'bo_up_2' || lv.kind === 'bo_dn_2';

    const col =
      lv.kind === 'res'
        ? downColor
        : lv.kind === 'sup'
          ? upColor
          : lv.kind === 'bo_up_2' || (lv.kind === 'bo_up' && lv.levelIndex === 2)
            ? boUp2Col
            : lv.kind === 'bo_dn_2' || (lv.kind === 'bo_dn' && lv.levelIndex === 2)
              ? boDn2Col
              : lv.kind === 'bo_up_1' || lv.kind === 'bo_up' || lv.kind === 'res_bo'
                ? boUp1Col
                : boDn1Col;

    // Horizontal level line starting from chart left boundary (plotLeftX) across to plotRightX
    ctx.globalAlpha = isBreakout
      ? lv.triggered
        ? 0.95
        : isLevel2
          ? 0.8
          : 0.88
      : 0.68;
    ctx.strokeStyle = col;
    ctx.lineWidth = isBreakout
      ? isLevel2
        ? compact ? 1.15 : 1.4
        : compact ? 1.35 : 1.7
      : compact ? 1.05 : 1.25;

    ctx.setLineDash(
      isBreakout
        ? lv.triggered
          ? []
          : isLevel2
            ? [5, 3]
            : [7, 4]
        : [5, 4]
    );
    ctx.beginPath();
    ctx.moveTo(Math.round(plotLeftX) + 0.5, yLine);
    ctx.lineTo(Math.round(plotRightX) + 0.5, yLine);
    ctx.stroke();
    ctx.setLineDash([]);

    // Compact vertical axis label tag right at the left chart axis boundary (plotLeftX)
    if (drawBadges) {
      const text = lv.compactLabel;
      const tw = Math.ceil(ctx.measureText(text).width + 8);
      const bh = 14;
      const bx = Math.max(2, Math.round(plotLeftX) - tw - 4);
      const minY = plotTopY + 3;
      const maxY = Math.max(minY, plotTopY + plotHeight - bh - 3);
      const baseBy = clamp(yRaw - bh / 2, minY, maxY);
      const step = bh + 2;
      const preferDir =
        lv.kind === 'res' ||
        lv.kind === 'bo_up' ||
        lv.kind === 'bo_up_1' ||
        lv.kind === 'bo_up_2' ||
        lv.kind === 'res_bo'
          ? -1
          : 1;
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
      ctx.fillStyle = rgbaHex(bgColor, 0.95);
      ctx.fill();
      ctx.strokeStyle = rgbaHex(col, isBreakout ? 0.92 : 0.75);
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = col;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + tw / 2, by + bh / 2 + 0.5);
    }
  }

  ctx.restore();
}
