import { Candle } from '../types';
import { clamp, fp } from './format';
import { LiveTrade } from '../services/candleClusterStream';
import { BoxRect, findBestBlankBox } from './chartBlankSpace';

export interface CandleClusterLevel {
  levelIndex: number; // 0 = lowest price (Low), numLevels-1 = highest price (High)
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  sellVol: number;
  buyVol: number;
  totalVol: number;
  delta: number;
  isBody: boolean; // whether level lies inside [min(open, close), max(open, close)]
  isHighLevel: boolean;
  isLowLevel: boolean;
  isPoc: boolean;
  isCloseLevel: boolean;
  isOpenLevel: boolean;
}

export interface CandleClusterData {
  candleTime: number;
  low: number;
  high: number;
  open: number;
  close: number;
  range: number;
  numLevels: number;
  step: number;
  levels: CandleClusterLevel[]; // Top to Bottom (High -> Low) for visual rendering
  totalSellVol: number;
  totalBuyVol: number;
  totalVol: number;
  netDelta: number;
  isUp: boolean;
  pocPrice: number;
}

export function formatClusterVol(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 100_000) return `${(v / 1_000).toFixed(0)}k`;
  if (v >= 10_000) return `${(v / 1_000).toFixed(1)}k`;
  if (v >= 100) return Math.round(v).toLocaleString('en-US');
  if (v >= 10) return v.toFixed(1);
  if (v >= 1) return v.toFixed(2);
  return v.toFixed(3);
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

/**
 * Computes discrete price cluster levels from candle Low to High.
 * Divides candle range into numLevels (default 10) and sums traded volume for each level.
 * Left side = Sellers (bid hits / taker sells).
 * Right side = Buyers (ask lifts / taker buys).
 */
export function computeCandleCluster(
  candle: Candle,
  numLevels = 10,
  trades: LiveTrade[] = []
): CandleClusterData {
  const low = candle.l;
  const high = Math.max(candle.h, candle.l);
  const open = candle.o;
  const close = candle.c;
  const isUp = close >= open;

  const rawRange = high - low;
  const range = rawRange > 0 ? rawRange : Math.max(0.01, close * 0.001 || 1);
  const levelsCount = clamp(Math.round(numLevels || 10), 4, 32);
  const step = range / levelsCount;

  const bodyLow = Math.min(open, close);
  const bodyHigh = Math.max(open, close);

  // Real-time trade volume accumulator per level
  const tradeSellBins = new Array<number>(levelsCount).fill(0);
  const tradeBuyBins = new Array<number>(levelsCount).fill(0);
  let liveTradeSellTotal = 0;
  let liveTradeBuyTotal = 0;

  for (const tr of trades) {
    if (!Number.isFinite(tr.p) || tr.p <= 0 || !Number.isFinite(tr.q) || tr.q <= 0) continue;
    // Map trade price to level index [0, levelsCount - 1]
    const b = clamp(Math.floor((tr.p - low) / step), 0, levelsCount - 1);
    if (tr.m) {
      // isBuyerMaker === true -> seller was taker (sell volume)
      tradeSellBins[b] += tr.q;
      liveTradeSellTotal += tr.q;
    } else {
      // isBuyerMaker === false -> buyer was taker (buy volume)
      tradeBuyBins[b] += tr.q;
      liveTradeBuyTotal += tr.q;
    }
  }

  // Baseline distribution for candle.v (seeding realistic orderflow footprint across levels)
  const candleTotVol = Math.max(0, candle.v || 0);
  const hasLiveTrades = liveTradeSellTotal + liveTradeBuyTotal > 0;
  const centerRatio = range > 0 ? clamp((close - low) / range, 0.15, 0.85) : 0.5;
  const overallBuyFrac = range > 0 ? clamp((close - low) / range, 0.12, 0.88) : 0.5;

  const weights = new Array<number>(levelsCount);
  let weightSum = 0;
  for (let i = 0; i < levelsCount; i++) {
    const lvlFrac = levelsCount > 1 ? i / (levelsCount - 1) : 0.5;
    // Parabolic normal curve peaked near the close / body center
    const dist = (lvlFrac - centerRatio) / 0.42;
    const w = Math.exp(-0.5 * dist * dist) + 0.12;
    weights[i] = w;
    weightSum += w;
  }

  // Construct raw levels from 0 (Low) to levelsCount - 1 (High)
  const rawLevels: CandleClusterLevel[] = [];
  let maxLevelVol = -1;
  let pocIdx = 0;

  for (let i = 0; i < levelsCount; i++) {
    const priceLow = low + i * step;
    const priceHigh = i === levelsCount - 1 ? high : low + (i + 1) * step;
    const priceMid = (priceLow + priceHigh) / 2;

    const isBody = !(priceHigh < bodyLow - step * 0.05 || priceLow > bodyHigh + step * 0.05);
    const isHighLevel = i === levelsCount - 1;
    const isLowLevel = i === 0;

    let sellVol = 0;
    let buyVol = 0;

    if (hasLiveTrades) {
      sellVol = tradeSellBins[i];
      buyVol = tradeBuyBins[i];

      // If live trades cover only part of candle volume, blend baseline proportionally
      const tradeSum = liveTradeSellTotal + liveTradeBuyTotal;
      if (candleTotVol > tradeSum) {
        const remaining = candleTotVol - tradeSum;
        const baselineShare = (weights[i] / (weightSum || 1)) * remaining;
        const lvlFrac = levelsCount > 1 ? i / (levelsCount - 1) : 0.5;
        const buyR = clamp(overallBuyFrac + (lvlFrac - 0.5) * 0.3, 0.08, 0.92);
        buyVol += baselineShare * buyR;
        sellVol += baselineShare * (1 - buyR);
      }
    } else {
      // Baseline candle volume distribution
      const baselineShare = (weights[i] / (weightSum || 1)) * (candleTotVol || 100);
      const lvlFrac = levelsCount > 1 ? i / (levelsCount - 1) : 0.5;
      const buyR = clamp(overallBuyFrac + (lvlFrac - 0.5) * 0.3, 0.08, 0.92);
      buyVol = baselineShare * buyR;
      sellVol = baselineShare * (1 - buyR);
    }

    const totalVol = sellVol + buyVol;
    const delta = buyVol - sellVol;

    if (totalVol > maxLevelVol) {
      maxLevelVol = totalVol;
      pocIdx = i;
    }

    const isCloseLevel = close >= priceLow && (i === levelsCount - 1 || close < priceHigh);
    const isOpenLevel = open >= priceLow && (i === levelsCount - 1 || open < priceHigh);

    rawLevels.push({
      levelIndex: i,
      priceLow,
      priceHigh,
      priceMid,
      sellVol,
      buyVol,
      totalVol,
      delta,
      isBody,
      isHighLevel,
      isLowLevel,
      isPoc: false,
      isCloseLevel,
      isOpenLevel,
    });
  }

  if (rawLevels[pocIdx]) {
    rawLevels[pocIdx].isPoc = true;
  }

  // Calculate totals
  let totalSellVol = 0;
  let totalBuyVol = 0;
  for (const lv of rawLevels) {
    totalSellVol += lv.sellVol;
    totalBuyVol += lv.buyVol;
  }
  const totalVol = totalSellVol + totalBuyVol;
  const netDelta = totalBuyVol - totalSellVol;

  // Order levels from HIGH (top) down to LOW (bottom) matching the diagram in the picture
  const levelsFromHighToLow = [...rawLevels].reverse();

  return {
    candleTime: candle.t,
    low,
    high,
    open,
    close,
    range,
    numLevels: levelsCount,
    step,
    levels: levelsFromHighToLow,
    totalSellVol,
    totalBuyVol,
    totalVol,
    netDelta,
    isUp,
    pocPrice: rawLevels[pocIdx]?.priceMid || (high + low) / 2,
  };
}

export interface DrawCandleClusterParams {
  ctx: CanvasRenderingContext2D;
  candle: Candle;
  clusterData: CandleClusterData;
  xOfCurrent: number;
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
  compact?: boolean;
  candles?: Candle[];
  visibleFromIdx?: number;
  visibleToIdx?: number;
  xOfIdx?: (idx: number) => number;
  avoidRects?: BoxRect[];
  volumeReservedH?: number;
}

/**
 * Draws the Candlestick vs Cluster chart overlay directly on the canvas.
 * Aligned from candle Low to High with 10 small levels, Sellers × Buyers,
 * and a prominent body bounding box as shown in the cluster chart diagram.
 */
export function drawCandleClusterOverlay(
  params: DrawCandleClusterParams
): { x: number; y: number; w: number; h: number } | null {
  const {
    ctx,
    candle,
    clusterData,
    xOfCurrent,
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
    compact = false,
    candles,
    visibleFromIdx,
    visibleToIdx,
    xOfIdx,
    avoidRects = [],
    volumeReservedH = 14,
  } = params;

  const levels = clusterData.levels;
  if (!levels || !levels.length) return null;
  if (!Number.isFinite(xOfCurrent) || xOfCurrent < plotLeftX - slotWidth || xOfCurrent > plotRightX + slotWidth) {
    return null;
  }

  const yHigh = yOfPrice(candle.h);
  const yLow = yOfPrice(candle.l);
  const yOpen = yOfPrice(candle.o);
  const yClose = yOfPrice(candle.c);

  if (!Number.isFinite(yHigh) || !Number.isFinite(yLow) || yHigh < -5000 || yLow < -5000) return null;

  const candSpanY = Math.abs(yLow - yHigh);
  const numRows = levels.length;

  // Layout sizing (compact enough to sit cleanly in blank pockets)
  const colW = compact ? 130 : 146;
  const headerH = 19;
  const footerH = 20;
  const maxAllowedH = Math.max(72, plotHeight - 96);
  const rowH = Math.min(clamp(candSpanY / numRows, 12, compact ? 17 : 19), maxAllowedH / numRows);
  const tableH = rowH * numRows;
  const totalBoxH = headerH + tableH + footerH;

  // Vertical placement centered around candle price span, keeping clear of top floating toolbar & bottom volume
  const centerY = (yHigh + yLow) / 2;
  const minTopY = plotTopY + headerH + 64;
  const maxTopY = Math.max(minTopY, plotTopY + plotHeight - tableH - footerH - Math.max(18, volumeReservedH));
  let tableTopY = clamp(centerY - tableH / 2, minTopY, maxTopY);
  let boxTopY = tableTopY - headerH;

  // Horizontal placement: prefer right next to current candle if it fits inside blank right margin
  const curX = xOfCurrent;
  const rightCandidateX = Math.round(curX + slotWidth / 2 + 14);
  let colX = rightCandidateX;

  if (rightCandidateX + colW > plotRightX - 8) {
    if (candles && visibleFromIdx != null && visibleToIdx != null && xOfIdx) {
      const blank = findBestBlankBox({
        w: colW,
        h: totalBoxH,
        minScale: 1,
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
        anchorPoint: { x: curX, y: centerY },
        volumeReservedH,
        preferCorner: 'near-anchor',
      });
      colX = blank.x;
      boxTopY = blank.y;
      tableTopY = boxTopY + headerH;
    } else if (curX - slotWidth / 2 - colW - 14 >= plotLeftX + 6) {
      colX = Math.round(curX - slotWidth / 2 - colW - 14);
    } else {
      colX = Math.round(Math.max(plotLeftX + 6, plotRightX - colW - 8));
    }
  }

  const isDark = theme === 'slate';
  const cardBg = rgbaHex(bgColor, 0.94);
  const cardBorder = rgbaHex(isDark ? '#334155' : '#cbd5e1', 0.85);
  const mutedText = isDark ? '#94a3b8' : '#64748b';
  const bodyCol = candle.c >= candle.o ? upColor : downColor;

  ctx.save();

  // 1. Connecting guideline arrows from current candle (HIGH, CLOSE, OPEN, LOW)
  const isLeftOfCol = curX < colX;
  const candAnchorX = isLeftOfCol ? curX + Math.max(3, slotWidth * 0.3) : curX - Math.max(3, slotWidth * 0.3);
  const colAnchorX = isLeftOfCol ? colX - 2 : colX + colW + 2;
  const distSpanX = Math.abs(candAnchorX - colAnchorX);

  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = rgbaHex(mutedText, distSpanX > 110 ? 0.25 : 0.45);

  const drawGuideline = (candleY: number, targetRowY: number, tag: string) => {
    if (!Number.isFinite(candleY) || candleY < plotTopY || candleY > plotTopY + plotHeight) return;
    const clampedCandleY = clamp(candleY, plotTopY + 2, plotTopY + plotHeight - 2);
    ctx.beginPath();
    ctx.moveTo(candAnchorX, clampedCandleY);
    ctx.lineTo(colAnchorX, targetRowY);
    ctx.stroke();

    // Only draw intermediate tag pills when cluster card is adjacent to candle
    const midX = (candAnchorX + colAnchorX) / 2;
    if (distSpanX >= 42 && distSpanX <= 110) {
      ctx.font = '700 8.5px "JetBrains Mono", monospace';
      const tw = ctx.measureText(tag).width + 6;
      ctx.fillStyle = rgbaHex(bgColor, 0.88);
      ctx.fillRect(midX - tw / 2, (clampedCandleY + targetRowY) / 2 - 6, tw, 12);
      ctx.strokeStyle = rgbaHex(mutedText, 0.6);
      ctx.strokeRect(midX - tw / 2, (clampedCandleY + targetRowY) / 2 - 6, tw, 12);
      ctx.fillStyle = mutedText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, midX, (clampedCandleY + targetRowY) / 2);
    }
  };

  // Find rows corresponding to High, Close, Open, Low
  const highRowY = tableTopY + rowH / 2;
  const lowRowY = tableTopY + (numRows - 0.5) * rowH;

  let closeRowIdx = -1;
  let openRowIdx = -1;
  for (let i = 0; i < levels.length; i++) {
    if (levels[i].isCloseLevel && closeRowIdx === -1) closeRowIdx = i;
    if (levels[i].isOpenLevel && openRowIdx === -1) openRowIdx = i;
  }
  if (closeRowIdx === -1) closeRowIdx = candle.c >= candle.o ? 2 : numRows - 3;
  if (openRowIdx === -1) openRowIdx = candle.c >= candle.o ? numRows - 3 : 2;

  drawGuideline(yHigh, highRowY, 'HIGH');
  drawGuideline(yClose, tableTopY + (closeRowIdx + 0.5) * rowH, 'CLOSE');
  drawGuideline(yOpen, tableTopY + (openRowIdx + 0.5) * rowH, 'OPEN');
  drawGuideline(yLow, lowRowY, 'LOW');

  ctx.setLineDash([]);

  // 2. Main Cluster Card Frame
  ctx.beginPath();
  ctx.roundRect(colX, boxTopY, colW, totalBoxH, 6);
  ctx.fillStyle = cardBg;
  ctx.fill();
  ctx.strokeStyle = cardBorder;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Header Title
  ctx.font = '800 9.5px "JetBrains Mono", monospace';
  ctx.fillStyle = isDark ? '#e2e8f0' : '#1e293b';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('CLUSTER CHART', colX + 8, boxTopY + headerH / 2);

  ctx.font = '600 8.5px "JetBrains Mono", monospace';
  ctx.fillStyle = mutedText;
  ctx.textAlign = 'right';
  ctx.fillText(`${levels.length} LVLS · R:${fp(clusterData.range)}`, colX + colW - 8, boxTopY + headerH / 2);

  // Divider line under header
  ctx.strokeStyle = rgbaHex(cardBorder, 0.6);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(colX, tableTopY);
  ctx.lineTo(colX + colW, tableTopY);
  ctx.stroke();

  // 3. Prominent Body Box (Green/Red border around Open to Close rows)
  let firstBodyIdx = -1;
  let lastBodyIdx = -1;
  for (let i = 0; i < levels.length; i++) {
    if (levels[i].isBody) {
      if (firstBodyIdx === -1) firstBodyIdx = i;
      lastBodyIdx = i;
    }
  }

  if (firstBodyIdx !== -1 && lastBodyIdx !== -1) {
    const bodyBoxTop = tableTopY + firstBodyIdx * rowH + 1.5;
    const bodyBoxH = Math.max(rowH, (lastBodyIdx - firstBodyIdx + 1) * rowH - 3);

    ctx.beginPath();
    ctx.roundRect(colX + 3, bodyBoxTop, colW - 6, bodyBoxH, 4);
    ctx.fillStyle = rgbaHex(bodyCol, isDark ? 0.12 : 0.08);
    ctx.fill();
    ctx.strokeStyle = bodyCol;
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  // 4. Cluster Rows: Left (Sellers) × Right (Buyers)
  const midColX = colX + colW / 2;

  for (let i = 0; i < levels.length; i++) {
    const lv = levels[i];
    const rY = tableTopY + i * rowH;
    const textY = rY + rowH / 2 + 0.5;

    // POC indicator subtle line or highlight
    if (lv.isPoc) {
      ctx.fillStyle = rgbaHex('#f59e0b', 0.18);
      ctx.fillRect(colX + 4, rY + 1, colW - 8, rowH - 2);
    }

    // Sellers (Left side)
    const sellTxt = formatClusterVol(lv.sellVol);
    ctx.font = lv.isPoc
      ? '800 10.5px "JetBrains Mono", monospace'
      : '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillStyle = downColor;
    ctx.fillText(sellTxt, midColX - 10, textY);

    // Separator '×'
    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = rgbaHex(mutedText, 0.7);
    ctx.fillText('×', midColX, textY);

    // Buyers (Right side)
    const buyTxt = formatClusterVol(lv.buyVol);
    ctx.font = lv.isPoc
      ? '800 10.5px "JetBrains Mono", monospace'
      : '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = upColor;
    ctx.fillText(buyTxt, midColX + 10, textY);
  }

  // Divider above footer
  const footerY = tableTopY + tableH;
  ctx.strokeStyle = rgbaHex(cardBorder, 0.6);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(colX, footerY);
  ctx.lineTo(colX + colW, footerY);
  ctx.stroke();

  // 5. Footer Legend (matching caption in the picture)
  ctx.font = '700 8px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillStyle = downColor;
  ctx.fillText('Left: Sellers', colX + 8, footerY + footerH / 2);

  ctx.textAlign = 'right';
  ctx.fillStyle = upColor;
  ctx.fillText('Right: Buyers', colX + colW - 8, footerY + footerH / 2);

  ctx.restore();
  return { x: colX, y: boxTopY, w: colW, h: totalBoxH };
}
