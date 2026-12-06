import { Candle, SymbolSource } from '../types';
import { LiveTrade } from '../services/candleClusterStream';
import { clamp, fp } from './format';
import { BoxRect, findBestBlankBox } from './chartBlankSpace';

export type ZoomBoxRect = BoxRect;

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

export function resolveLowerZoomTf(
  currentTf: string,
  preferred: string | undefined,
  src: SymbolSource
): string {
  if (src === 'nse') {
    return currentTf === '1wk' || currentTf === '1w' ? '1d' : '';
  }

  const pref = (preferred || 'auto').trim();
  const curMins = TF_MIN_MAP[currentTf] ?? 60;

  if (pref && pref !== 'auto') {
    if (src === 'yf') {
      if (['1m', '5m', '15m', '1h', '1d'].includes(pref)) return pref;
      return '5m';
    }
    if (['1s', '1m', '5m', '15m', '1h', '4h', '1d'].includes(pref)) return pref;
  }

  // Auto lower timeframe step-down for live price magnification
  if (src === 'yf') {
    if (curMins >= 10080) return '1h';
    if (curMins >= 1440) return '15m';
    if (curMins >= 240) return '15m';
    if (curMins >= 60) return '5m';
    if (curMins >= 15) return '1m';
    return '1m';
  }

  // Crypto (Binance Spot / Futures)
  if (curMins >= 43200) return '1d';
  if (curMins >= 10080) return '4h';
  if (curMins >= 1440) return '1h';
  if (curMins >= 240) return '15m';
  if (curMins >= 60) return '5m';
  if (curMins >= 15) return '1m';
  if (curMins >= 5) return '1m';
  return '1s';
}

export function tfToMs(tf: string): number {
  const m = TF_MIN_MAP[tf];
  return m ? Math.round(m * 60_000) : 60_000;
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

export interface DrawLowerTfZoomParams {
  ctx: CanvasRenderingContext2D;
  candles: Candle[];
  lowerCandles: Candle[];
  lowerTf: string;
  liveTrades?: LiveTrade[];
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
 * Draws a compact zoomed Lower-Timeframe Line Chart inside the blank area of the chart,
 * connected with subtle magnifying projection lines to the current live candle price.
 */
export function drawLowerTfZoomOverlay(params: DrawLowerTfZoomParams): ZoomBoxRect | null {
  const {
    ctx,
    candles,
    lowerCandles,
    lowerTf,
    liveTrades = [],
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
  if (!n) return null;

  const lastBar = candles[n - 1];
  const livePrice = lastBar.c;
  if (!Number.isFinite(livePrice) || livePrice <= 0) return null;

  const plotW = plotRightX - plotLeftX;
  if (plotW < 230 || plotHeight < 170) return null;

  const boxW = compact ? 158 : Math.min(194, Math.max(166, Math.round(plotW * 0.19)));
  const boxH = compact ? 86 : 100;

  // Build zoomed price points from lowerCandles + live price/trades
  const pts: { t: number; p: number }[] = [];
  const srcBars = lowerCandles.length > 0 ? lowerCandles : candles.slice(-24);
  const stepMs = tfToMs(lowerTf || '1m');

  if (lowerTf === '1s' && liveTrades.length >= 6) {
    // Use real-time 1s / trade stream tail combined with recent lowerCandles
    const baseSlice = srcBars.slice(-45);
    for (const b of baseSlice) {
      pts.push({ t: b.t, p: b.c });
    }
    const lastBaseT = pts.length ? pts[pts.length - 1].t : 0;
    for (const tr of liveTrades.slice(-60)) {
      if (tr.t > lastBaseT && Number.isFinite(tr.p) && tr.p > 0) {
        pts.push({ t: tr.t, p: tr.p });
      }
    }
  } else {
    const tail = srcBars.slice(-64);
    for (const b of tail) {
      pts.push({ t: b.t, p: b.c });
    }
  }

  // Always synchronize the rightmost point with live chart price
  if (pts.length === 0) {
    pts.push({ t: lastBar.t - stepMs, p: lastBar.o }, { t: lastBar.t, p: livePrice });
  } else {
    const lastPt = pts[pts.length - 1];
    const nowTs = Math.max(lastBar.t, Date.now());
    const curBucket = Math.floor(nowTs / Math.max(1000, stepMs)) * Math.max(1000, stepMs);
    if (curBucket > lastPt.t) {
      pts.push({ t: curBucket, p: livePrice });
    } else {
      pts[pts.length - 1] = { t: lastPt.t, p: livePrice };
    }
  }

  if (pts.length < 2) return null;

  // Exhaustively scan 2D chart plot to pick truly blank unutilised area
  const curX = xOfIdx(n - 1);
  const yCur = yOfPrice(livePrice);
  const curVisible =
    Number.isFinite(curX) &&
    curX >= plotLeftX - slotWidth &&
    curX <= plotRightX + slotWidth &&
    Number.isFinite(yCur) &&
    yCur >= plotTopY &&
    yCur <= plotTopY + plotHeight;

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
    avoidRects,
    anchorPoint: curVisible ? { x: curX, y: yCur } : null,
    volumeReservedH,
    preferCorner: 'right-bottom',
  });

  // Compute min/max/open/last inside the zoomed window
  let minP = Infinity;
  let maxP = -Infinity;
  for (const pt of pts) {
    if (pt.p < minP) minP = pt.p;
    if (pt.p > maxP) maxP = pt.p;
  }
  if (!Number.isFinite(minP) || !Number.isFinite(maxP)) return null;
  if (maxP <= minP) {
    const pad = Math.max(livePrice * 0.0005, 1e-6);
    minP -= pad;
    maxP += pad;
  }

  const firstP = pts[0].p;
  const pctChg = firstP > 0 ? ((livePrice - firstP) / firstP) * 100 : 0;
  const isUp = livePrice >= firstP;
  const trendCol = isUp ? upColor : downColor;
  const isDark = theme === 'slate';
  const mutedText = isDark ? '#94a3b8' : '#64748b';
  const textCol = isDark ? '#e2e8f0' : '#0f172a';
  const borderCol = rgbaHex(trendCol, isDark ? 0.45 : 0.4);

  ctx.save();

  // 1. Magnifying Zoom Connector Rays from live candle close point to the inset box
  if (curVisible) {
    const bx0 = bestRect.x;
    const by0 = bestRect.y;
    const bx1 = bestRect.x + bestRect.w;
    const by1 = bestRect.y + bestRect.h;

    // Small target focus ring at current candle price
    ctx.strokeStyle = rgbaHex(trendCol, 0.85);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(curX, yCur, 5.5, 0, Math.PI * 2);
    ctx.stroke();

    // Connect target point to the two corners on the side facing the live candle
    const dx = (bx0 + bx1) / 2 - curX;
    const dy = (by0 + by1) / 2 - yCur;
    let p1x: number;
    let p1y: number;
    let p2x: number;
    let p2y: number;
    if (Math.abs(dx) >= Math.abs(dy)) {
      const edgeX = dx >= 0 ? bx0 : bx1;
      p1x = edgeX;
      p1y = by0 + 8;
      p2x = edgeX;
      p2y = by1 - 8;
    } else {
      const edgeY = dy >= 0 ? by0 : by1;
      p1x = bx0 + 10;
      p1y = edgeY;
      p2x = bx1 - 10;
      p2y = edgeY;
    }

    ctx.strokeStyle = rgbaHex(trendCol, 0.36);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(curX, yCur);
    ctx.lineTo(p1x, p1y);
    ctx.moveTo(curX, yCur);
    ctx.lineTo(p2x, p2y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 2. Inset Card Shell
  ctx.shadowColor = isDark ? 'rgba(0,0,0,0.45)' : 'rgba(15,23,42,0.14)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 3;

  ctx.beginPath();
  ctx.roundRect(bestRect.x, bestRect.y, bestRect.w, bestRect.h, 8);
  ctx.fillStyle = rgbaHex(bgColor, 0.93);
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = borderCol;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // 3. Header Strip
  const hdrH = 20;
  ctx.fillStyle = rgbaHex(trendCol, isDark ? 0.1 : 0.08);
  ctx.beginPath();
  ctx.roundRect(bestRect.x + 1, bestRect.y + 1, bestRect.w - 2, hdrH, [7, 7, 0, 0]);
  ctx.fill();

  // Live indicator dot
  const dotX = bestRect.x + 10;
  const dotY = bestRect.y + hdrH / 2 + 0.5;
  ctx.fillStyle = trendCol;
  ctx.beginPath();
  ctx.arc(dotX, dotY, 2.7, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '800 9px "JetBrains Mono", monospace';
  ctx.fillStyle = textCol;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const hdrTitle = `${(lowerTf || '1m').toUpperCase()} ZOOM`;
  ctx.fillText(hdrTitle, dotX + 7, dotY);

  // Percentage change over zoomed span
  const pctStr = `${pctChg >= 0 ? '+' : ''}${pctChg.toFixed(2)}%`;
  ctx.font = '700 9px "JetBrains Mono", monospace';
  ctx.fillStyle = trendCol;
  ctx.textAlign = 'right';
  ctx.fillText(pctStr, bestRect.x + bestRect.w - 8, dotY);

  // Header divider
  ctx.strokeStyle = rgbaHex(mutedText, 0.22);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(bestRect.x, bestRect.y + hdrH);
  ctx.lineTo(bestRect.x + bestRect.w, bestRect.y + hdrH);
  ctx.stroke();

  // 4. Inner Line Chart Area
  const padX = 8;
  const priceColW = compact ? 52 : 60;
  const plotX0 = bestRect.x + padX;
  const plotX1 = bestRect.x + bestRect.w - priceColW;
  const plotY0 = bestRect.y + hdrH + 7;
  const plotY1 = bestRect.y + bestRect.h - 14;
  const innerW = Math.max(20, plotX1 - plotX0);
  const innerH = Math.max(20, plotY1 - plotY0);

  const yMap = (price: number) => {
    const ratio = (price - minP) / (maxP - minP);
    return plotY1 - ratio * innerH;
  };

  // Subtle High/Low guide lines + open baseline
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = rgbaHex(mutedText, 0.22);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(plotX0, plotY0);
  ctx.lineTo(plotX1, plotY0);
  ctx.moveTo(plotX0, plotY1);
  ctx.lineTo(plotX1, plotY1);
  ctx.stroke();
  ctx.setLineDash([]);

  // High & Low price labels on right axis column of the zoom box
  ctx.font = '600 8px "JetBrains Mono", monospace';
  ctx.fillStyle = rgbaHex(mutedText, 0.85);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(fp(maxP), bestRect.x + bestRect.w - 6, plotY0 + 1);
  ctx.fillText(fp(minP), bestRect.x + bestRect.w - 6, plotY1 - 1);

  // Build X/Y screen coords for line points
  const coords: { x: number; y: number }[] = [];
  for (let i = 0; i < pts.length; i++) {
    const x = plotX0 + (i / (pts.length - 1)) * innerW;
    const y = clamp(yMap(pts[i].p), plotY0, plotY1);
    coords.push({ x, y });
  }

  // Area fill under lower-TF line
  const grad = ctx.createLinearGradient(0, plotY0, 0, plotY1);
  grad.addColorStop(0, rgbaHex(trendCol, isDark ? 0.26 : 0.2));
  grad.addColorStop(1, rgbaHex(trendCol, 0.01));

  ctx.beginPath();
  ctx.moveTo(coords[0].x, plotY1);
  for (const pt of coords) {
    ctx.lineTo(pt.x, pt.y);
  }
  ctx.lineTo(coords[coords.length - 1].x, plotY1);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Line stroke
  ctx.beginPath();
  ctx.moveTo(coords[0].x, coords[0].y);
  for (let i = 1; i < coords.length; i++) {
    ctx.lineTo(coords[i].x, coords[i].y);
  }
  ctx.strokeStyle = trendCol;
  ctx.lineWidth = 1.65;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();

  // Horizontal live price dashed line & badge inside zoom box
  const tip = coords[coords.length - 1];
  ctx.setLineDash([3, 2]);
  ctx.strokeStyle = rgbaHex(trendCol, 0.7);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(plotX0, tip.y);
  ctx.lineTo(plotX1 + 2, tip.y);
  ctx.stroke();
  ctx.setLineDash([]);

  // Glowing live dot at tip
  ctx.fillStyle = rgbaHex(trendCol, 0.28);
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, 5.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = trendCol;
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, 2.5, 0, Math.PI * 2);
  ctx.fill();

  // Live Price Pill on right margin of zoom box (avoid overlapping H/L labels visually by filling solid bg)
  const pillTxt = fp(livePrice);
  ctx.font = '800 8.5px "JetBrains Mono", monospace';
  const pillW = Math.min(priceColW + 2, Math.ceil(ctx.measureText(pillTxt).width + 8));
  const pillH = 13;
  const pillX = bestRect.x + bestRect.w - pillW - 4;
  const pillY = clamp(tip.y - pillH / 2, plotY0 - 4, plotY1 - pillH + 4);

  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, 3);
  ctx.fillStyle = trendCol;
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillTxt, pillX + pillW / 2, pillY + pillH / 2 + 0.5);

  // Bottom span footer
  const spanMins = Math.max(1, Math.round(((pts[pts.length - 1].t - pts[0].t) || stepMs * pts.length) / 60_000));
  const spanLabel =
    spanMins >= 1440
      ? `${Math.round(spanMins / 1440)}d window`
      : spanMins >= 60
        ? `${Math.round(spanMins / 60)}h window`
        : `${spanMins}m window`;
  ctx.font = '600 7.5px "JetBrains Mono", monospace';
  ctx.fillStyle = rgbaHex(mutedText, 0.75);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`-${spanLabel}`, plotX0, bestRect.y + bestRect.h - 3);

  ctx.textAlign = 'right';
  ctx.fillStyle = trendCol;
  ctx.fillText('LIVE', plotX1, bestRect.y + bestRect.h - 3);

  ctx.restore();
  return bestRect;
}
