import { Candle, SymbolSource } from '../types';
import { clamp, fp } from './format';
import { findBestBlankBox } from './chartBlankSpace';
import { ZoomBoxRect } from './lowerTfZoom';

const TF_MIN_MAP: Record<string, number> = {
  '1s': 1 / 60,
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '1h': 60,
  '4h': 240,
  '1d': 1440,
  '1w': 10080,
  '1wk': 10080,
  '1M': 43200,
};

export function resolveHigherCandleOverlayTf(
  currentTf: string,
  preferred: string | undefined,
  src: SymbolSource
): string {
  const curMins = TF_MIN_MAP[currentTf] ?? 60;
  const pref = (preferred || 'auto').trim();

  if (pref && pref !== 'auto') {
    let normalized = pref;
    if (src === 'nse') {
      normalized = pref === '1w' || pref === '1wk' ? '1wk' : pref === '1M' ? '1M' : '1d';
    } else if (src === 'yf') {
      if (pref === '1w' || pref === '1wk') normalized = '1wk';
      else if (['15m', '1h', '4h', '1d', '1M'].includes(pref)) normalized = pref;
      else normalized = '4h';
    } else {
      if (pref === '1wk') normalized = '1w';
      if (!TF_MIN_MAP[normalized]) normalized = '4h';
    }
    const prefMins = TF_MIN_MAP[normalized] ?? 0;
    if (prefMins > curMins) return normalized;
  }

  // Auto natural step-up (1h -> 4h, 15m -> 1h, 5m -> 1h, 4h -> 1d, etc.)
  if (src === 'nse') {
    if (curMins < 1440) return '1d';
    if (curMins < 10080) return '1wk';
    if (curMins < 43200) return '1M';
    return '';
  }

  if (curMins < 1) return '1m';
  if (curMins <= 1) return '15m';
  if (curMins <= 5) return '1h';
  if (curMins <= 15) return '1h';
  if (curMins <= 60) return '4h';
  if (curMins < 1440) return '1d';
  if (curMins < 10080) return src === 'bn' ? '1w' : '1wk';
  if (curMins < 43200) return '1M';
  return '';
}

export function formatHtfShortLabel(tf: string): string {
  if (tf === '1wk' || tf === '1w') return '1W';
  if (tf === '1M') return '1M';
  return tf.toUpperCase();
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

function rectsOverlap(a: ZoomBoxRect, b: ZoomBoxRect, pad = 6): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    a.x - pad >= b.x + b.w ||
    a.y + a.h + pad <= b.y ||
    a.y - pad >= b.y + b.h
  );
}

function getBucketStartMs(refMs: number, htf: string, src: SymbolSource): { startMs: number; endMs: number } {
  const useUtc = src === 'bn';
  const offsetMs = useUtc ? 0 : 19_800_000; // IST for NSE / Yahoo equities

  if (htf === '1M') {
    const d = new Date(refMs + offsetMs);
    const startShifted = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const endShifted = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    return { startMs: startShifted - offsetMs, endMs: endShifted - offsetMs };
  }

  if (htf === '1w' || htf === '1wk') {
    const d = new Date(refMs + offsetMs);
    const day = d.getUTCDay();
    const diffToMon = (day + 6) % 7;
    const startShifted = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon);
    return { startMs: startShifted - offsetMs, endMs: startShifted - offsetMs + 7 * 86_400_000 };
  }

  if (htf === '1d') {
    const d = new Date(refMs + offsetMs);
    const startShifted = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    return { startMs: startShifted - offsetMs, endMs: startShifted - offsetMs + 86_400_000 };
  }

  const mins = TF_MIN_MAP[htf] ?? 240;
  const bucketMs = Math.max(60_000, Math.round(mins * 60_000));
  const startMs = Math.floor(refMs / bucketMs) * bucketMs;
  return { startMs, endMs: startMs + bucketMs };
}

function formatRemainingTime(remMs: number): string {
  if (!Number.isFinite(remMs) || remMs <= 0) return '0s';
  const totalSec = Math.floor(remMs / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export interface HigherTfFormation {
  htf: string;
  label: string;
  bucketStartMs: number;
  bucketEndMs: number;
  firstIdx: number;
  lastIdx: number;
  constituentBars: Candle[];
  expectedSubCount: number;
  combined: {
    o: number;
    h: number;
    l: number;
    c: number;
    v: number;
  };
}

export function computeHigherTfFormation(params: {
  candles: Candle[];
  htfCandles?: Candle[];
  currentTf: string;
  higherTf: string;
  src: SymbolSource;
}): HigherTfFormation | null {
  const { candles, htfCandles = [], currentTf, higherTf, src } = params;
  const n = candles.length;
  if (!n || !higherTf) return null;

  const lastBar = candles[n - 1];
  const { startMs: computedStart, endMs: computedEnd } = getBucketStartMs(lastBar.t, higherTf, src);

  let bucketStartMs = computedStart;
  let bucketEndMs = computedEnd;
  let matchingHtfBar: Candle | null = null;

  // Prefer official HTF candle if it aligns with the active higher-TF window
  if (htfCandles.length > 0) {
    const latest = htfCandles[htfCandles.length - 1];
    if (src === 'yf' && higherTf === '4h') {
      // htfCandles for YF 4h are 1h bars: aggregate any belonging to computedStart..computedEnd
      const block = htfCandles.filter((b) => b.t >= computedStart && b.t < computedEnd);
      if (block.length > 0) {
        let hi = -Infinity;
        let lo = Infinity;
        let vol = 0;
        for (const b of block) {
          if (b.h > hi) hi = b.h;
          if (b.l < lo) lo = b.l;
          vol += b.v || 0;
        }
        matchingHtfBar = {
          t: block[0].t,
          o: block[0].o,
          h: hi,
          l: lo,
          c: block[block.length - 1].c,
          v: vol,
          closed: false,
        };
      }
    } else if (
      latest &&
      latest.t >= computedStart - 60_000 &&
      latest.t <= lastBar.t + 60_000
    ) {
      matchingHtfBar = latest;
      bucketStartMs = latest.t;
      if (bucketEndMs <= bucketStartMs) {
        bucketEndMs = bucketStartMs + (computedEnd - computedStart);
      }
    }
  }

  // Locate constituent bars on the current chart belonging to this HTF candle
  let firstIdx = n - 1;
  for (let i = n - 1; i >= 0; i--) {
    if (candles[i].t < bucketStartMs) break;
    firstIdx = i;
  }

  const constituentBars = candles.slice(firstIdx, n);
  if (!constituentBars.length) return null;

  const curMins = TF_MIN_MAP[currentTf] ?? 60;
  const htfMins = TF_MIN_MAP[higherTf] ?? 240;
  const expectedSubCount = Math.max(1, Math.round(htfMins / Math.max(1 / 60, curMins)));

  let o = matchingHtfBar ? matchingHtfBar.o : constituentBars[0].o;
  let h = matchingHtfBar ? matchingHtfBar.h : -Infinity;
  let l = matchingHtfBar ? matchingHtfBar.l : Infinity;
  let v = 0;

  for (const b of constituentBars) {
    if (b.h > h) h = b.h;
    if (b.l < l) l = b.l;
    v += b.v || 0;
  }
  const c = lastBar.c;
  if (!Number.isFinite(o) || o <= 0) o = constituentBars[0].o;
  h = Math.max(h, c, o);
  l = Math.min(l, c, o);
  if (matchingHtfBar && matchingHtfBar.v > v) v = matchingHtfBar.v;

  return {
    htf: higherTf,
    label: formatHtfShortLabel(higherTf),
    bucketStartMs,
    bucketEndMs,
    firstIdx,
    lastIdx: n - 1,
    constituentBars,
    expectedSubCount,
    combined: { o, h, l, c, v },
  };
}

export interface DrawHigherTfCandleParams {
  ctx: CanvasRenderingContext2D;
  candles: Candle[];
  htfCandles?: Candle[];
  currentTf: string;
  higherTf: string;
  src: SymbolSource;
  visibleFromIdx: number;
  visibleToIdx: number;
  xOfIdx: (idx: number) => number;
  yOfPrice: (price: number) => number;
  slotWidth: number;
  plotLeftX: number;
  plotRightX: number;
  plotTopY: number;
  plotHeight: number;
  theme?: string;
  upColor?: string;
  downColor?: string;
  bgColor?: string;
  avoidRects?: ZoomBoxRect[];
  volumeReservedH?: number;
  compact?: boolean;
}

/**
 * 1) Marks the current higher-timeframe forming region directly over its constituent candles
 *    (e.g., groups the active 1h candles that belong to the current 4h candle with an outer bracket & badge).
 * 2) Displays the resulting combined forming single HTF candle inside a clean enclosed card
 *    placed automatically in an unutilised blank area of the chart.
 */
export function drawHigherTfCandleOverlay(params: DrawHigherTfCandleParams): ZoomBoxRect | null {
  const {
    ctx,
    candles,
    htfCandles = [],
    currentTf,
    higherTf,
    src,
    visibleFromIdx,
    visibleToIdx,
    xOfIdx,
    yOfPrice,
    slotWidth,
    plotLeftX,
    plotRightX,
    plotTopY,
    plotHeight,
    theme = 'slate',
    upColor = '#22c55e',
    downColor = '#ef4444',
    bgColor = '#0f172a',
    avoidRects = [],
    volumeReservedH = 14,
    compact = false,
  } = params;

  const n = candles.length;
  if (!n || !higherTf) return null;

  const plotW = plotRightX - plotLeftX;
  if (plotW < 230 || plotHeight < 175) return null;

  const form = computeHigherTfFormation({
    candles,
    htfCandles,
    currentTf,
    higherTf,
    src,
  });
  if (!form) return null;

  const { o, h, l, c } = form.combined;
  if (!Number.isFinite(o) || !Number.isFinite(c) || o <= 0) return null;

  const isUp = c >= o;
  const candleCol = isUp ? upColor : downColor;
  const accentCol = theme === 'slate' ? '#a78bfa' : '#7c3aed';
  const isDark = theme === 'slate';
  const mutedText = isDark ? '#94a3b8' : '#64748b';
  const textCol = isDark ? '#e2e8f0' : '#0f172a';

  // --- 1. Compute constituent bracket bounds on main chart ---
  const xFirst = xOfIdx(form.firstIdx);
  const xLast = xOfIdx(form.lastIdx);
  const yMarkTop = yOfPrice(h);
  const yMarkBot = yOfPrice(l);

  const bracketVisible =
    Number.isFinite(xFirst) &&
    Number.isFinite(xLast) &&
    Number.isFinite(yMarkTop) &&
    Number.isFinite(yMarkBot) &&
    yMarkTop > -5000 &&
    yMarkBot > -5000 &&
    xLast >= plotLeftX - slotWidth &&
    xFirst <= plotRightX + slotWidth;

  const halfBar = Math.max(3, slotWidth * 0.44);
  const brX0 = clamp(Math.round(xFirst - halfBar - 4), plotLeftX + 2, plotRightX - 10);
  const brX1 = clamp(Math.round(xLast + halfBar + 4), brX0 + 10, plotRightX - 2);
  const brY0 = clamp(Math.round(Math.min(yMarkTop, yMarkBot) - 6), plotTopY + 4, plotTopY + plotHeight - 20);
  const brY1 = clamp(Math.round(Math.max(yMarkTop, yMarkBot) + 6), brY0 + 16, plotTopY + plotHeight - 4);
  const bracketRect: ZoomBoxRect | null = bracketVisible
    ? { x: brX0, y: brY0, w: Math.max(12, brX1 - brX0), h: Math.max(18, brY1 - brY0) }
    : null;

  // --- 2. Exhaustively scan 2D plot to find an unutilised blank area ---
  const boxW = compact ? 156 : Math.min(188, Math.max(162, Math.round(plotW * 0.18)));
  const boxH = compact ? 92 : 106;

  const allAvoids: ZoomBoxRect[] = [...avoidRects];
  if (bracketRect) allAvoids.push(bracketRect);

  const bestRect = findBestBlankBox({
    w: boxW,
    h: boxH,
    minScale: 0.78,
    candles,
    visibleFromIdx,
    visibleToIdx,
    xOfIdx,
    yOfPrice,
    slotWidth,
    plotLeftX,
    plotRightX,
    plotTopY,
    plotHeight,
    avoidRects: allAvoids,
    anchorPoint: bracketRect ? { x: bracketRect.x, y: bracketRect.y + bracketRect.h / 2 } : null,
    volumeReservedH,
    preferCorner: 'left-bottom',
  });

  ctx.save();

  // --- 3. Draw Main-Chart Mark around the current HTF base candles (e.g., 4H BASE over 1h candles) ---
  if (bracketRect) {
    ctx.beginPath();
    ctx.roundRect(bracketRect.x, bracketRect.y, bracketRect.w, bracketRect.h, 5);
    ctx.fillStyle = rgbaHex(accentCol, isDark ? 0.06 : 0.045);
    ctx.fill();

    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = rgbaHex(accentCol, 0.72);
    ctx.lineWidth = 1.15;
    ctx.stroke();
    ctx.setLineDash([]);

    // Small tag above/below bracket marking what candles are grouped
    const subTag = `${form.label} BASE · ${form.constituentBars.length}/${form.expectedSubCount}`;
    ctx.font = '700 8.5px "JetBrains Mono", monospace';
    const tagW = Math.ceil(ctx.measureText(subTag).width + 10);
    const tagH = 14;
    const tagX = clamp(
      Math.round(bracketRect.x + bracketRect.w / 2 - tagW / 2),
      plotLeftX + 4,
      plotRightX - tagW - 4
    );
    const placeAbove = bracketRect.y - tagH - 3 >= plotTopY + 4;
    const tagY = placeAbove ? bracketRect.y - tagH - 3 : Math.min(plotTopY + plotHeight - tagH - 4, bracketRect.y + bracketRect.h + 3);

    ctx.beginPath();
    ctx.roundRect(tagX, tagY, tagW, tagH, 3);
    ctx.fillStyle = rgbaHex(bgColor, 0.9);
    ctx.fill();
    ctx.strokeStyle = rgbaHex(accentCol, 0.75);
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = accentCol;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(subTag, tagX + tagW / 2, tagY + tagH / 2 + 0.5);

    // Subtle projection rays connecting bracketed base bars to the enclosed HTF candle inset
    const brMidX = bracketRect.x + bracketRect.w / 2;
    const brMidY = bracketRect.y + bracketRect.h / 2;
    const bxMidX = bestRect.x + bestRect.w / 2;
    const bxMidY = bestRect.y + bestRect.h / 2;
    const dx = bxMidX - brMidX;
    const dy = bxMidY - brMidY;

    let srcX: number;
    let srcY1: number;
    let srcY2: number;
    let dstX: number;
    let dstY1: number;
    let dstY2: number;

    if (Math.abs(dx) >= Math.abs(dy)) {
      srcX = dx >= 0 ? bracketRect.x + bracketRect.w : bracketRect.x;
      srcY1 = bracketRect.y + 4;
      srcY2 = bracketRect.y + bracketRect.h - 4;
      dstX = dx >= 0 ? bestRect.x : bestRect.x + bestRect.w;
      dstY1 = bestRect.y + 10;
      dstY2 = bestRect.y + bestRect.h - 10;
    } else {
      srcX = brMidX;
      srcY1 = dy >= 0 ? bracketRect.y + bracketRect.h : bracketRect.y;
      srcY2 = srcY1;
      dstX = bxMidX;
      dstY1 = dy >= 0 ? bestRect.y : bestRect.y + bestRect.h;
      dstY2 = dstY1;
    }

    ctx.strokeStyle = rgbaHex(accentCol, 0.34);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    if (Math.abs(dx) >= Math.abs(dy)) {
      ctx.moveTo(srcX, srcY1);
      ctx.lineTo(dstX, dstY1);
      ctx.moveTo(srcX, srcY2);
      ctx.lineTo(dstX, dstY2);
    } else {
      ctx.moveTo(bracketRect.x + 6, srcY1);
      ctx.lineTo(bestRect.x + 10, dstY1);
      ctx.moveTo(bracketRect.x + bracketRect.w - 6, srcY2);
      ctx.lineTo(bestRect.x + bestRect.w - 10, dstY2);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // --- 4. Enclosed HTF Single Forming Candle Card ---
  ctx.shadowColor = isDark ? 'rgba(0,0,0,0.45)' : 'rgba(15,23,42,0.14)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 3;

  ctx.beginPath();
  ctx.roundRect(bestRect.x, bestRect.y, bestRect.w, bestRect.h, 8);
  ctx.fillStyle = rgbaHex(bgColor, 0.94);
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = rgbaHex(accentCol, isDark ? 0.55 : 0.5);
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // Header Strip
  const hdrH = 20;
  ctx.fillStyle = rgbaHex(accentCol, isDark ? 0.13 : 0.09);
  ctx.beginPath();
  ctx.roundRect(bestRect.x + 1, bestRect.y + 1, bestRect.w - 2, hdrH, [7, 7, 0, 0]);
  ctx.fill();

  const dotX = bestRect.x + 10;
  const dotY = bestRect.y + hdrH / 2 + 0.5;
  ctx.fillStyle = candleCol;
  ctx.beginPath();
  ctx.arc(dotX, dotY, 2.7, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '800 9px "JetBrains Mono", monospace';
  ctx.fillStyle = textCol;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${form.label} CANDLE`, dotX + 7, dotY);

  const pctChg = o > 0 ? ((c - o) / o) * 100 : 0;
  const pctStr = `${pctChg >= 0 ? '+' : ''}${pctChg.toFixed(2)}%`;
  ctx.font = '700 9px "JetBrains Mono", monospace';
  ctx.fillStyle = candleCol;
  ctx.textAlign = 'right';
  ctx.fillText(pctStr, bestRect.x + bestRect.w - 8, dotY);

  // Header divider
  ctx.strokeStyle = rgbaHex(mutedText, 0.22);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(bestRect.x, bestRect.y + hdrH);
  ctx.lineTo(bestRect.x + bestRect.w, bestRect.y + hdrH);
  ctx.stroke();

  // Inner Enclosed Formation Area
  const padX = 8;
  const priceColW = compact ? 54 : 62;
  const innerX0 = bestRect.x + padX;
  const innerX1 = bestRect.x + bestRect.w - priceColW;
  const innerY0 = bestRect.y + hdrH + 8;
  const innerY1 = bestRect.y + bestRect.h - 17;
  const innerW = Math.max(36, innerX1 - innerX0);
  const innerH = Math.max(24, innerY1 - innerY0);

  let minP = l;
  let maxP = h;
  if (maxP <= minP) {
    const pad = Math.max(c * 0.0005, 1e-6);
    minP -= pad;
    maxP += pad;
  }

  const yMap = (price: number) => {
    const ratio = (price - minP) / (maxP - minP);
    return clamp(innerY1 - ratio * innerH, innerY0, innerY1);
  };

  // Subtle High/Low guide lines across inner enclosed chart
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = rgbaHex(mutedText, 0.22);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(innerX0, innerY0);
  ctx.lineTo(innerX1, innerY0);
  ctx.moveTo(innerX0, innerY1);
  ctx.lineTo(innerX1, innerY1);
  ctx.stroke();
  ctx.setLineDash([]);

  // High & Low labels on mini right axis
  ctx.font = '600 8px "JetBrains Mono", monospace';
  ctx.fillStyle = rgbaHex(mutedText, 0.85);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(fp(h), bestRect.x + bestRect.w - 6, innerY0 + 1);
  ctx.fillText(fp(l), bestRect.x + bestRect.w - 6, innerY1 - 1);

  // Split inner horizontal space:
  // Left micro-sequence (constituent bars forming this HTF candle) -> Single Combined Forming Candle
  const subBars = form.constituentBars;
  const showSubSeq = subBars.length >= 2 && subBars.length <= 16 && innerW >= 95;
  const seqW = showSubSeq ? Math.round(innerW * 0.44) : 0;
  const singleZoneX0 = showSubSeq ? innerX0 + seqW + 10 : innerX0;
  const singleZoneW = Math.max(30, innerX1 - singleZoneX0);

  if (showSubSeq) {
    const totalSlots = Math.max(subBars.length, Math.min(form.expectedSubCount, 8));
    const slotW = seqW / totalSlots;
    const barW = Math.max(2.5, Math.min(8, slotW * 0.62));

    for (let i = 0; i < subBars.length; i++) {
      const sb = subBars[i];
      const cx = innerX0 + (i + 0.5) * slotW;
      const syH = yMap(sb.h);
      const syL = yMap(sb.l);
      const syO = yMap(sb.o);
      const syC = yMap(sb.c);
      const sUp = sb.c >= sb.o;
      const sCol = rgbaHex(sUp ? upColor : downColor, 0.8);

      ctx.strokeStyle = sCol;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, syH);
      ctx.lineTo(cx, syL);
      ctx.stroke();

      const bTop = Math.min(syO, syC);
      const bH = Math.max(2, Math.abs(syC - syO));
      ctx.fillStyle = sCol;
      ctx.fillRect(cx - barW / 2, bTop, barW, bH);
    }

    // Ghost placeholders for remaining unformed sub-bars in this HTF candle
    for (let i = subBars.length; i < totalSlots; i++) {
      const cx = innerX0 + (i + 0.5) * slotW;
      ctx.strokeStyle = rgbaHex(mutedText, 0.25);
      ctx.setLineDash([2, 2]);
      ctx.strokeRect(cx - barW / 2, innerY0 + innerH * 0.25, barW, innerH * 0.5);
      ctx.setLineDash([]);
    }

    // Subtle divider arrow separating base bars from combined candle
    const divX = innerX0 + seqW + 4;
    ctx.strokeStyle = rgbaHex(accentCol, 0.35);
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(divX, innerY0 + 2);
    ctx.lineTo(divX, innerY1 - 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Enclosed background highlight behind the single combined candle
  const candCenterX = singleZoneX0 + singleZoneW / 2;
  const candBodyW = clamp(Math.round(singleZoneW * 0.42), 14, 28);
  const enclW = candBodyW + 14;
  ctx.beginPath();
  ctx.roundRect(candCenterX - enclW / 2, innerY0 - 2, enclW, innerH + 4, 5);
  ctx.fillStyle = rgbaHex(candleCol, isDark ? 0.08 : 0.06);
  ctx.fill();
  ctx.strokeStyle = rgbaHex(candleCol, 0.28);
  ctx.lineWidth = 1;
  ctx.stroke();

  // Combined Single Candle (High/Low wicks + Open/Close body)
  const yH = yMap(h);
  const yL = yMap(l);
  const yO = yMap(o);
  const yC = yMap(c);

  // Wick
  ctx.strokeStyle = candleCol;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(candCenterX, yH);
  ctx.lineTo(candCenterX, yL);
  ctx.stroke();

  // Body
  const bodyTop = Math.min(yO, yC);
  const bodyH = Math.max(2.5, Math.abs(yC - yO));
  ctx.beginPath();
  ctx.roundRect(candCenterX - candBodyW / 2, bodyTop, candBodyW, bodyH, 2.5);
  ctx.fillStyle = candleCol;
  ctx.fill();

  // Open dotted marker inside candle zone
  ctx.setLineDash([2, 2]);
  ctx.strokeStyle = rgbaHex(textCol, 0.5);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(singleZoneX0 + 2, yO);
  ctx.lineTo(innerX1, yO);
  ctx.stroke();

  // Live Close dashed line across to price pill
  ctx.setLineDash([3, 2]);
  ctx.strokeStyle = rgbaHex(candleCol, 0.8);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(candCenterX + candBodyW / 2, yC);
  ctx.lineTo(innerX1 + 2, yC);
  ctx.stroke();
  ctx.setLineDash([]);

  // Live Close Price Pill on right margin
  const pillTxt = fp(c);
  ctx.font = '800 8.5px "JetBrains Mono", monospace';
  const pillW = Math.min(priceColW + 2, Math.ceil(ctx.measureText(pillTxt).width + 8));
  const pillH = 13;
  const pillX = bestRect.x + bestRect.w - pillW - 4;
  const pillY = clamp(yC - pillH / 2, innerY0 - 4, innerY1 - pillH + 4);

  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, 3);
  ctx.fillStyle = candleCol;
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillTxt, pillX + pillW / 2, pillY + pillH / 2 + 0.5);

  // Footer strip (Sub-bar progress + countdown)
  const remMs = Math.max(0, form.bucketEndMs - Math.max(Date.now(), candles[n - 1].t));
  const leftFoot = `${form.constituentBars.length}/${form.expectedSubCount}×${currentTf.toUpperCase()} BARS`;
  const rightFoot = remMs > 0 ? `${formatRemainingTime(remMs)}` : 'FORMING';

  ctx.font = '600 7.5px "JetBrains Mono", monospace';
  ctx.fillStyle = rgbaHex(mutedText, 0.82);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(leftFoot, innerX0, bestRect.y + bestRect.h - 3);

  ctx.textAlign = 'right';
  ctx.fillStyle = accentCol;
  ctx.fillText(rightFoot, innerX1, bestRect.y + bestRect.h - 3);

  ctx.restore();
  return bestRect;
}
