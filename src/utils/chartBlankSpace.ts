import { Candle } from '../types';
import { clamp } from './format';

export interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function rectsOverlap(a: BoxRect, b: BoxRect, pad = 6): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    a.x - pad >= b.x + b.w ||
    a.y + a.h + pad <= b.y ||
    a.y - pad >= b.y + b.h
  );
}

function overlapArea(a: BoxRect, b: BoxRect, pad = 0): number {
  const ox = Math.max(0, Math.min(a.x + a.w + pad, b.x + b.w + pad) - Math.max(a.x - pad, b.x - pad));
  const oy = Math.max(0, Math.min(a.y + a.h + pad, b.y + b.h + pad) - Math.max(a.y - pad, b.y - pad));
  return ox * oy;
}

export interface FindBlankBoxParams {
  w: number;
  h: number;
  minScale?: number;
  candles: Candle[];
  visibleFromIdx: number;
  visibleToIdx: number;
  xOfIdx: (idx: number) => number;
  yOfPrice: (price: number) => number;
  slotWidth: number;
  plotLeftX: number;
  plotRightX: number;
  plotTopY: number;
  plotHeight: number;
  avoidRects?: BoxRect[];
  softAvoidRects?: BoxRect[];
  anchorPoint?: { x: number; y: number } | null;
  volumeReservedH?: number;
  preferCorner?: 'left-bottom' | 'left-top' | 'right-bottom' | 'right-top' | 'near-anchor';
}

interface CandleScreenSpan {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  isRecent: boolean;
}

/**
 * Exhaustively scans the chart plot area on a fine 2D grid to locate an unutilised blank area
 * that avoids visible candles/wicks, previously placed overlays, HUD bars, and bottom volume bars.
 */
export function findBestBlankBox(params: FindBlankBoxParams): BoxRect {
  const {
    w,
    h,
    minScale = 0.84,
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
    avoidRects = [],
    softAvoidRects = [],
    anchorPoint = null,
    volumeReservedH = 0,
    preferCorner = 'near-anchor',
  } = params;

  const plotW = Math.max(60, plotRightX - plotLeftX);
  const padSide = 10;
  const minX = Math.round(plotLeftX + padSide);
  const maxXBase = Math.round(plotRightX - padSide);

  // Reserve space below top HUD strip & above bottom volume underlay / axis buttons
  const topBound = Math.round(plotTopY + 12);
  const botBound = Math.round(
    plotTopY + plotHeight - Math.max(22, volumeReservedH + 10)
  );

  // Build visible candle screen-space bounding boxes once
  const n = candles.length;
  const fromI = Math.max(0, visibleFromIdx);
  const toI = Math.min(n - 1, visibleToIdx);
  const halfSlot = Math.max(2.5, slotWidth * 0.48);
  const barSpans: CandleScreenSpan[] = [];

  for (let i = fromI; i <= toI; i++) {
    const cx = xOfIdx(i);
    if (!Number.isFinite(cx) || cx + halfSlot < plotLeftX || cx - halfSlot > plotRightX) continue;
    const yH = yOfPrice(candles[i].h);
    const yL = yOfPrice(candles[i].l);
    if (!Number.isFinite(yH) || !Number.isFinite(yL) || yH < -5000 || yL < -5000) continue;
    barSpans.push({
      x0: cx - halfSlot,
      x1: cx + halfSlot,
      y0: Math.min(yH, yL) - 5,
      y1: Math.max(yH, yL) + 5,
      isRecent: i >= n - 4,
    });
  }

  // Standard HUD safe zones (top-left hovered OHLC strip, compact top-right Tools icon, bottom-right Live button)
  const hudZones: BoxRect[] = [
    {
      x: plotLeftX,
      y: plotTopY,
      w: Math.min(340, plotW * 0.45),
      h: 36,
    },
    {
      x: Math.round(plotRightX - 135),
      y: plotTopY,
      w: 135,
      h: 40,
    },
    {
      x: Math.round(plotRightX - 90),
      y: Math.round(plotTopY + plotHeight - 36),
      w: 90,
      h: 36,
    },
    ...softAvoidRects,
  ];

  const evaluateBox = (boxW: number, boxH: number): { rect: BoxRect; candlePenalty: number; score: number } => {
    const bw = Math.min(boxW, Math.max(88, maxXBase - minX));
    const bh = Math.min(boxH, Math.max(64, plotHeight - 40));

    const maxX = Math.max(minX, maxXBase - bw);
    const minY = Math.min(topBound, Math.round(plotTopY + plotHeight - bh - 12));
    const maxY = Math.max(minY, botBound - bh);

    // Fine 2D scan across the plot + exact edge coordinates around avoidRects
    const stepX = Math.max(12, Math.round((maxX - minX) / 24));
    const stepY = Math.max(10, Math.round((maxY - minY) / 20));

    const xs = new Set<number>([minX, maxX]);
    for (let x = minX; x <= maxX; x += stepX) xs.add(Math.round(x));
    const ys = new Set<number>([minY, maxY, Math.round(plotTopY + 64)]);
    for (let y = minY; y <= maxY; y += stepY) ys.add(Math.round(y));

    // Probe exact flush positions adjacent to existing overlays (left/right/above/below)
    for (const av of avoidRects) {
      const gap = 8;
      if (av.x - gap - bw >= minX) xs.add(Math.round(av.x - gap - bw));
      if (av.x + av.w + gap <= maxX) xs.add(Math.round(av.x + av.w + gap));
      if (av.y - gap - bh >= plotTopY + 12) ys.add(Math.round(av.y - gap - bh));
      if (av.y + av.h + gap <= maxY) ys.add(Math.round(av.y + av.h + gap));
    }

    // Probe directly right of anchor (if space)
    if (anchorPoint && Number.isFinite(anchorPoint.x)) {
      const rightOfAnchor = Math.round(anchorPoint.x + Math.max(14, slotWidth * 0.7) + 10);
      if (rightOfAnchor <= maxX) xs.add(rightOfAnchor);
      if (Number.isFinite(anchorPoint.y)) {
        ys.add(clamp(Math.round(anchorPoint.y - bh / 2), minY, maxY));
      }
    }

    let bestRect: BoxRect = { x: minX, y: maxY, w: bw, h: bh };
    let bestScore = Infinity;
    let bestCandlePenalty = Infinity;

    for (const rawX of xs) {
      const rx = clamp(rawX, minX, maxX);
      for (const rawY of ys) {
        const ry = clamp(rawY, minY, Math.round(plotTopY + plotHeight - bh - 10));
        const r: BoxRect = { x: rx, y: ry, w: bw, h: bh };

        // 1. Hard exclusion against other overlay cards (Cluster / LTF / HTF / Bracket)
        let cardOverlapPenalty = 0;
        for (const av of avoidRects) {
          const area = overlapArea(r, av, 8);
          if (area > 0) {
            cardOverlapPenalty += 400_000 + area * 30;
          }
        }

        // 2. Exact overlap against all visible price candles & wicks
        let candlePenalty = 0;
        let minClearance = 120;
        for (let i = 0; i < barSpans.length; i++) {
          const b = barSpans[i];
          const ox = Math.min(r.x + r.w + 5, b.x1) - Math.max(r.x - 5, b.x0);
          if (ox > 0) {
            const oy = Math.min(r.y + r.h + 5, b.y1) - Math.max(r.y - 5, b.y0);
            if (oy > 0) {
              candlePenalty += (ox * oy) * (b.isRecent ? 2.5 : 1.0) + (b.isRecent ? 900 : 220);
              minClearance = 0;
            } else {
              const distY = Math.max(b.y0 - (r.y + r.h), r.y - b.y1);
              if (distY < minClearance) minClearance = distY;
            }
          }
        }

        // 3. Strong penalty against HUD toolbars / bottom volume area
        let hudPenalty = 0;
        for (const hz of hudZones) {
          const area = overlapArea(r, hz, 3);
          if (area > 0) {
            hudPenalty += 3500 + area * 6;
          }
        }
        if (volumeReservedH > 0) {
          const volTop = plotTopY + plotHeight - volumeReservedH;
          if (r.y + r.h > volTop) {
            hudPenalty += 1200 + (r.y + r.h - volTop) * 45;
          }
        }

        // 4. Tie-breakers inside truly blank space
        const clearanceBonus = Math.min(36, minClearance) * 0.55;

        const normDistLeft = (rx - minX) / Math.max(1, maxX - minX);
        const normDistTop = (ry - minY) / Math.max(1, maxY - minY);
        let cornerBias = 0;
        if (preferCorner === 'left-bottom') {
          cornerBias = normDistLeft * 16 + (1 - normDistTop) * 12;
        } else if (preferCorner === 'left-top') {
          cornerBias = normDistLeft * 16 + normDistTop * 12;
        } else if (preferCorner === 'right-bottom') {
          cornerBias = (1 - normDistLeft) * 16 + (1 - normDistTop) * 12;
        } else if (preferCorner === 'right-top') {
          cornerBias = (1 - normDistLeft) * 16 + normDistTop * 12;
        } else if (anchorPoint) {
          const cx = rx + bw / 2;
          const cy = ry + bh / 2;
          const dist = Math.hypot(cx - anchorPoint.x, cy - anchorPoint.y);
          cornerBias = (dist / Math.max(100, plotW)) * 24;
        }

        const edgeDist = Math.min(rx - minX, maxX - rx) / Math.max(1, plotW);
        const centerPenalty = edgeDist * 12;

        const totalScore =
          cardOverlapPenalty +
          candlePenalty * 12 +
          hudPenalty +
          cornerBias +
          centerPenalty -
          clearanceBonus;

        if (totalScore < bestScore) {
          bestScore = totalScore;
          bestRect = r;
          bestCandlePenalty = candlePenalty;
        }
      }
    }

    return { rect: bestRect, candlePenalty: bestCandlePenalty, score: bestScore };
  };

  const full = evaluateBox(w, h);
  if (full.candlePenalty === 0 || minScale >= 0.99) {
    return full.rect;
  }

  // Try compact scales down to minScale if a smaller footprint fits cleanly with 0 candle overlap
  const midScale = (1 + minScale) / 2;
  const mid = evaluateBox(Math.round(w * midScale), Math.round(h * midScale));
  if (mid.candlePenalty === 0 || mid.candlePenalty < full.candlePenalty * 0.5) {
    return mid.rect;
  }

  const small = evaluateBox(Math.round(w * minScale), Math.round(h * minScale));
  if (small.candlePenalty < Math.min(full.candlePenalty, mid.candlePenalty) * 0.75) {
    return small.rect;
  }
  return mid.score < full.score ? mid.rect : full.rect;
}
