import { AnalyzeResult, Candle } from '../types';
import { PaneIndicators } from './indicators';
import { QuantPriceForecast } from './priceForecast';

export interface ChartDivergenceSegment {
  i1: number;
  p1: number;
  i2: number;
  p2: number;
  bullish: boolean;
  hidden: boolean;
  oscillator: 'RSI' | 'MACD' | 'RSI+MACD';
  tag: string;
}

export interface QuantChartColors {
  bg: string;
  mute: string;
  line: string;
  up: string;
  down: string;
  acc: string;
  acc2: string;
  tx: string;
}

function fillRoundedBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/**
 * Scan recent 90 candles for regular & hidden RSI/MACD divergences
 * anchored to 2-bar fractal swing highs and swing lows.
 */
export function detectChartDivergenceSegments(
  candles: Candle[],
  res: AnalyzeResult | null,
  ind: PaneIndicators | null
): ChartDivergenceSegment[] {
  const n = candles.length;
  const rsiArr = res?.rsi || ind?.rsi || [];
  const macdHist = ind?.hist || [];
  if (n < 30 || rsiArr.length !== n) return [];

  const start = Math.max(2, n - 92);
  const pivotLows: number[] = [];
  const pivotHighs: number[] = [];

  for (let i = start; i <= n - 3; i++) {
    const c = candles[i];
    if (
      c.l <= candles[i - 1].l &&
      c.l <= candles[i - 2].l &&
      c.l <= candles[i + 1].l &&
      c.l <= candles[i + 2].l
    ) {
      pivotLows.push(i);
    }
    if (
      c.h >= candles[i - 1].h &&
      c.h >= candles[i - 2].h &&
      c.h >= candles[i + 1].h &&
      c.h >= candles[i + 2].h
    ) {
      pivotHighs.push(i);
    }
  }

  const out: ChartDivergenceSegment[] = [];

  // Scan up to 3 most recent adjacent pivot low pairs for bullish divergences
  for (let idx = Math.max(1, pivotLows.length - 3); idx < pivotLows.length; idx++) {
    const i1 = pivotLows[idx - 1];
    const i2 = pivotLows[idx];
    if (i2 - i1 < 4 || i2 - i1 > 34) continue;
    const priceLL = candles[i2].l < candles[i1].l * 0.9993;
    const priceHL = candles[i2].l > candles[i1].l * 1.0007;
    const rsiHL = rsiArr[i2] > rsiArr[i1] + 2.5;
    const rsiLL = rsiArr[i2] < rsiArr[i1] - 2.5;
    const macdHL = macdHist.length === n && macdHist[i2] > macdHist[i1] && macdHist[i1] < 0;
    const macdLL = macdHist.length === n && macdHist[i2] < macdHist[i1];

    if (priceLL && (rsiHL || macdHL)) {
      const both = rsiHL && macdHL;
      const osc = both ? 'RSI+MACD' : rsiHL ? 'RSI' : 'MACD';
      out.push({
        i1,
        p1: candles[i1].l,
        i2,
        p2: candles[i2].l,
        bullish: true,
        hidden: false,
        oscillator: osc,
        tag: `BULL DIV (${osc})`,
      });
    } else if (priceHL && (rsiLL || macdLL)) {
      const both = rsiLL && macdLL;
      const osc = both ? 'RSI+MACD' : rsiLL ? 'RSI' : 'MACD';
      out.push({
        i1,
        p1: candles[i1].l,
        i2,
        p2: candles[i2].l,
        bullish: true,
        hidden: true,
        oscillator: osc,
        tag: `HID BULL (${osc})`,
      });
    }
  }

  // Scan up to 3 most recent adjacent pivot high pairs for bearish divergences
  for (let idx = Math.max(1, pivotHighs.length - 3); idx < pivotHighs.length; idx++) {
    const i1 = pivotHighs[idx - 1];
    const i2 = pivotHighs[idx];
    if (i2 - i1 < 4 || i2 - i1 > 34) continue;
    const priceHH = candles[i2].h > candles[i1].h * 1.0007;
    const priceLH = candles[i2].h < candles[i1].h * 0.9993;
    const rsiLH = rsiArr[i2] < rsiArr[i1] - 2.5;
    const rsiHH = rsiArr[i2] > rsiArr[i1] + 2.5;
    const macdLH = macdHist.length === n && macdHist[i2] < macdHist[i1] && macdHist[i1] > 0;
    const macdHH = macdHist.length === n && macdHist[i2] > macdHist[i1];

    if (priceHH && (rsiLH || macdLH)) {
      const both = rsiLH && macdLH;
      const osc = both ? 'RSI+MACD' : rsiLH ? 'RSI' : 'MACD';
      out.push({
        i1,
        p1: candles[i1].h,
        i2,
        p2: candles[i2].h,
        bullish: false,
        hidden: false,
        oscillator: osc,
        tag: `BEAR DIV (${osc})`,
      });
    } else if (priceLH && (rsiHH || macdHH)) {
      const both = rsiHH && macdHH;
      const osc = both ? 'RSI+MACD' : rsiHH ? 'RSI' : 'MACD';
      out.push({
        i1,
        p1: candles[i1].h,
        i2,
        p2: candles[i2].h,
        bullish: false,
        hidden: true,
        oscillator: osc,
        tag: `HID BEAR (${osc})`,
      });
    }
  }

  return out.sort((a, b) => a.i2 - b.i2).slice(-4);
}

/**
 * Dynamic Auto-Fibonacci Retracement & Extension Levels from active visible/recent swing.
 */
export function drawAutoFibonacciOverlay(params: {
  ctx: CanvasRenderingContext2D;
  candles: Candle[];
  i0: number;
  i1: number;
  xOf: (i: number) => number;
  yOf: (p: number) => number;
  plotLeftX: number;
  plotRightX: number;
  plotTopY: number;
  plotHeight: number;
  colors: QuantChartColors;
  formatPrice: (n: number) => string;
}) {
  const {
    ctx,
    candles,
    i0,
    i1,
    xOf,
    yOf,
    plotLeftX,
    plotRightX,
    plotTopY,
    plotHeight,
    colors,
    formatPrice,
  } = params;
  const n = candles.length;
  if (n < 18) return;

  const winStart = Math.max(0, Math.min(i0, n - 90));
  const winEnd = Math.min(n - 1, Math.max(i1, n - 1));
  if (winEnd - winStart < 10) return;

  let hiIdx = winStart;
  let loIdx = winStart;
  for (let i = winStart; i <= winEnd; i++) {
    if (candles[i].h > candles[hiIdx].h) hiIdx = i;
    if (candles[i].l < candles[loIdx].l) loIdx = i;
  }

  const hiP = candles[hiIdx].h;
  const loP = candles[loIdx].l;
  const span = hiP - loP;
  if (!(span > 0)) return;

  const upSwing = hiIdx > loIdx;
  const anchorLeftX = Math.max(plotLeftX, Math.min(xOf(Math.min(hiIdx, loIdx)), plotRightX - 140));

  const levels = [
    { r: 0, label: upSwing ? '0.0 (Hi)' : '0.0 (Lo)', price: upSwing ? hiP : loP, col: colors.mute, gp: false },
    { r: 0.382, label: '0.382', price: upSwing ? hiP - span * 0.382 : loP + span * 0.382, col: '#38bdf8', gp: false },
    { r: 0.5, label: '0.500', price: upSwing ? hiP - span * 0.5 : loP + span * 0.5, col: '#f59e0b', gp: true },
    { r: 0.618, label: '0.618 GP', price: upSwing ? hiP - span * 0.618 : loP + span * 0.618, col: '#fbbf24', gp: true },
    { r: 0.786, label: '0.786', price: upSwing ? hiP - span * 0.786 : loP + span * 0.786, col: '#a855f7', gp: false },
    { r: 1, label: upSwing ? '1.0 (Lo)' : '1.0 (Hi)', price: upSwing ? loP : hiP, col: colors.mute, gp: false },
    {
      r: 1.272,
      label: '1.272 Ext',
      price: upSwing ? loP + span * 1.272 : Math.max(1e-6, hiP - span * 1.272),
      col: '#10b981',
      gp: false,
    },
    {
      r: 1.618,
      label: '1.618 Ext',
      price: upSwing ? loP + span * 1.618 : Math.max(1e-6, hiP - span * 1.618),
      col: '#22c55e',
      gp: false,
    },
  ];

  ctx.save();
  // Golden pocket fill (0.500 .. 0.618)
  const y50 = yOf(levels[2].price);
  const y618 = yOf(levels[3].price);
  const gpTop = Math.max(plotTopY, Math.min(y50, y618));
  const gpBot = Math.min(plotTopY + plotHeight, Math.max(y50, y618));
  if (gpBot > gpTop) {
    ctx.fillStyle = '#f59e0b';
    ctx.globalAlpha = 0.06;
    ctx.fillRect(anchorLeftX, gpTop, Math.max(0, plotRightX - anchorLeftX), gpBot - gpTop);
  }

  // Connecting swing vector
  const xSwA = xOf(loIdx);
  const ySwA = yOf(loP);
  const xSwB = xOf(hiIdx);
  const ySwB = yOf(hiP);
  ctx.strokeStyle = colors.acc;
  ctx.globalAlpha = 0.38;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(xSwA, ySwA);
  ctx.lineTo(xSwB, ySwB);
  ctx.stroke();

  ctx.font = '600 9.5px "JetBrains Mono", monospace';
  const usedYs: number[] = [];

  for (const lv of levels) {
    const y = yOf(lv.price);
    if (y < plotTopY + 8 || y > plotTopY + plotHeight - 8) continue;

    ctx.strokeStyle = lv.col;
    ctx.globalAlpha = lv.gp ? 0.72 : 0.48;
    ctx.lineWidth = lv.gp ? 1.25 : 1;
    ctx.setLineDash(lv.r > 1 ? [5, 3] : [3, 3]);
    ctx.beginPath();
    ctx.moveTo(anchorLeftX, y);
    ctx.lineTo(plotRightX, y);
    ctx.stroke();

    // Avoid vertically overlapping Fib badges
    if (usedYs.some((uy) => Math.abs(uy - y) < 15)) continue;
    usedYs.push(y);

    const text = `Fib ${lv.label} · ${formatPrice(lv.price)}`;
    const tw = ctx.measureText(text).width + 10;
    const bx = Math.max(plotLeftX, plotRightX - tw - 6);
    const by = y - 7.5;

    ctx.globalAlpha = 0.92;
    ctx.fillStyle = colors.bg;
    fillRoundedBadge(ctx, bx, by, tw, 15, 4);
    ctx.fill();
    ctx.strokeStyle = lv.col;
    ctx.setLineDash([]);
    ctx.lineWidth = 0.85;
    ctx.globalAlpha = 0.55;
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.fillStyle = lv.col;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + 5, y);
  }

  ctx.restore();
}

/**
 * Draw Bullish / Bearish RSI & MACD Divergence Trendlines & Markers directly on price bars.
 */
export function drawChartDivergenceOverlay(params: {
  ctx: CanvasRenderingContext2D;
  segments: ChartDivergenceSegment[];
  i0: number;
  i1: number;
  xOf: (i: number) => number;
  yOf: (p: number) => number;
  plotLeftX: number;
  plotRightX: number;
  plotTopY: number;
  plotHeight: number;
  colors: QuantChartColors;
}) {
  const {
    ctx,
    segments,
    i0,
    i1,
    xOf,
    yOf,
    plotLeftX,
    plotRightX,
    plotTopY,
    plotHeight,
    colors,
  } = params;
  if (!segments.length) return;

  ctx.save();
  ctx.font = '700 9.5px "JetBrains Mono", monospace';

  for (const seg of segments) {
    if (seg.i2 < i0 - 2 || seg.i1 > i1 + 2) continue;
    const x1 = xOf(seg.i1);
    const y1 = yOf(seg.p1);
    const x2 = xOf(seg.i2);
    const y2 = yOf(seg.p2);
    const col = seg.bullish ? colors.up : colors.down;

    // Trendline linking pivot1 -> pivot2
    ctx.strokeStyle = col;
    ctx.lineWidth = seg.hidden ? 1.25 : 1.75;
    ctx.globalAlpha = 0.85;
    ctx.setLineDash(seg.hidden ? [3, 3] : [5, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Pivot anchor dots
    for (const [px, py] of [
      [x1, y1],
      [x2, y2],
    ]) {
      ctx.fillStyle = colors.bg;
      ctx.beginPath();
      ctx.arc(px, py, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // Badge anchored safely above pivot high / below pivot low
    const labelW = ctx.measureText(seg.tag).width + 10;
    const bx = Math.max(plotLeftX + 2, Math.min(plotRightX - labelW - 4, x2 - labelW / 2));
    const byRaw = seg.bullish ? y2 + 7 : y2 - 23;
    const by = Math.max(plotTopY + 4, Math.min(plotTopY + plotHeight - 20, byRaw));

    ctx.globalAlpha = 0.94;
    ctx.fillStyle = colors.bg;
    fillRoundedBadge(ctx, bx, by, labelW, 16, 4);
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.7;
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.fillStyle = col;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(seg.tag, bx + 5, by + 8);
  }

  ctx.restore();
}

/**
 * Project the 16-Engine Quantitative Price Forecast Cone (Base curve, ±1σ cone, Analog curve & T1/T2/SL)
 * directly on the right projection area of the chart.
 */
export function drawChartForecastConeOverlay(params: {
  ctx: CanvasRenderingContext2D;
  forecast: QuantPriceForecast;
  candles: Candle[];
  xOf: (logicalIdx: number) => number;
  yOf: (price: number) => number;
  plotLeftX: number;
  plotRightX: number;
  plotTopY: number;
  plotHeight: number;
  slotWidth: number;
  colors: QuantChartColors;
  formatPrice: (n: number) => string;
}) {
  const {
    ctx,
    forecast,
    candles,
    xOf,
    yOf,
    plotLeftX,
    plotRightX,
    plotTopY,
    plotHeight,
    slotWidth,
    colors,
    formatPrice,
  } = params;
  const n = candles.length;
  if (!n || !forecast.trajectory.length) return;

  const anchorIdx = n - 1;
  const anchorX = xOf(anchorIdx);
  if (anchorX < plotLeftX || anchorX > plotRightX + 40) return;

  // Map future trajectory steps gracefully onto right-whitespace (cap total projection span so visible even with small right offset)
  const availRightPx = Math.max(28, plotRightX - anchorX - 6);
  const lastAhead = Math.max(1, forecast.trajectory[forecast.trajectory.length - 1].barsAhead);
  const naturalPxPerBar = Math.max(2.5, slotWidth);
  const pxScale =
    lastAhead * naturalPxPerBar > availRightPx
      ? availRightPx / lastAhead
      : naturalPxPerBar;

  const pts = forecast.trajectory.map((step) => {
    const x = Math.min(plotRightX - 2, anchorX + step.barsAhead * pxScale);
    return {
      x,
      yBase: yOf(step.basePrice),
      yBull: yOf(step.bullPrice),
      yBear: yOf(step.bearPrice),
      yAnalog: step.analogPrice != null ? yOf(step.analogPrice) : null,
      step,
    };
  });

  if (pts.length < 2) return;

  const dirCol =
    forecast.bias === 'BULLISH'
      ? colors.up
      : forecast.bias === 'BEARISH'
        ? colors.down
        : colors.acc;

  ctx.save();

  // 1. ±1σ Cone Shading Polygon (bull path forward -> bear path backward)
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].yBull);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yBull);
  for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i].x, pts[i].yBear);
  ctx.closePath();
  ctx.fillStyle = dirCol;
  ctx.globalAlpha = 0.12;
  ctx.fill();

  // Bull/Bear cone border curves
  ctx.strokeStyle = dirCol;
  ctx.globalAlpha = 0.42;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].yBull);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yBull);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].yBear);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yBear);
  ctx.stroke();

  // 2. Historical Analog Median Path (Cyan Dashed)
  if (pts.every((p) => p.yAnalog != null)) {
    ctx.strokeStyle = '#06b6d4';
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].yAnalog!);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yAnalog!);
    ctx.stroke();
  }

  // 3. Base Quantitative Trajectory Line (Solid Highlight)
  ctx.setLineDash([]);
  ctx.strokeStyle = dirCol;
  ctx.globalAlpha = 0.95;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].yBase);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].yBase);
  ctx.stroke();

  // Endpoint target callout + Base / Bull / Bear node dots
  const endPt = pts[pts.length - 1];
  for (const [ny, nCol] of [
    [endPt.yBull, colors.up],
    [endPt.yBase, dirCol],
    [endPt.yBear, colors.down],
  ] as const) {
    if (ny >= plotTopY && ny <= plotTopY + plotHeight) {
      ctx.fillStyle = nCol;
      ctx.beginPath();
      ctx.arc(endPt.x, ny, ny === endPt.yBase ? 3.5 : 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Endpoint Horizon Forecast pill anchored cleanly inside plot right margin
  ctx.font = '700 9.5px "JetBrains Mono", monospace';
  const chgSign = forecast.predictedChangePct >= 0 ? '+' : '';
  const targetLabel = `${forecast.bias === 'BULLISH' ? '▲' : forecast.bias === 'BEARISH' ? '▼' : '◆'} Fcst ${formatPrice(
    forecast.predictedTargetPrice
  )} (${chgSign}${forecast.predictedChangePct.toFixed(2)}% · ${forecast.confidencePct}%)`;
  const tw = ctx.measureText(targetLabel).width + 10;
  const tx = Math.max(plotLeftX + 4, Math.min(plotRightX - tw - 4, endPt.x - tw));
  const ty = Math.max(plotTopY + 6, Math.min(plotTopY + plotHeight - 24, endPt.yBase - 9));

  ctx.globalAlpha = 0.95;
  ctx.fillStyle = colors.bg;
  fillRoundedBadge(ctx, tx, ty, tw, 18, 5);
  ctx.fill();
  ctx.strokeStyle = dirCol;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  ctx.fillStyle = dirCol;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(targetLabel, tx + 5, ty + 9);

  // Primary Plan Target 1 & Stop Loss micro horizontal guide lines from current bar -> right
  const primary = forecast.plans?.[0];
  if (primary) {
    const guides = [
      { price: primary.target1, label: `Fcst T1 · ${formatPrice(primary.target1)}`, col: colors.up },
      { price: primary.stopLoss, label: `Fcst SL · ${formatPrice(primary.stopLoss)}`, col: colors.down },
    ];
    for (const gd of guides) {
      const yg = yOf(gd.price);
      if (yg < plotTopY + 8 || yg > plotTopY + plotHeight - 8) continue;
      ctx.strokeStyle = gd.col;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(anchorX, yg);
      ctx.lineTo(plotRightX, yg);
      ctx.stroke();
      ctx.setLineDash([]);

      const gtw = ctx.measureText(gd.label).width + 8;
      const gbx = Math.max(plotLeftX + 4, plotRightX - gtw - 6);
      const gby = yg - 7;
      if (Math.abs(yg - (ty + 9)) < 16 && Math.abs(gbx - tx) < tw) continue;
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = colors.bg;
      fillRoundedBadge(ctx, gbx, gby, gtw, 14, 3);
      ctx.fill();
      ctx.fillStyle = gd.col;
      ctx.fillText(gd.label, gbx + 4, yg);
    }
  }

  ctx.restore();
}

export interface VolumeClimaxMarker {
  idx: number;
  price: number;
  rvol: number;
  bullish: boolean;
  absorption: boolean;
}

export interface ChartVolumeAnalysis {
  rvolNow: number;
  rvolTier: 'Climax' | 'High' | 'Normal' | 'Dry';
  buyVolPct: number;
  sellVolPct: number;
  netDelta20: number;
  cvdTrend: 'Rising' | 'Falling' | 'Bull Div' | 'Bear Div';
  regimeLabel: 'Accumulation' | 'Markup Expansion' | 'Climax Exhaustion' | 'Low-Vol Pullback' | 'Distribution';
  pocPrice: number;
  hvnPrices: number[];
  lvnPrice: number | null;
  climaxBars: VolumeClimaxMarker[];
  climaxCount30: number;
}

/**
 * Compute comprehensive chart volume intelligence from active candlesticks and PaneIndicators.
 */
export function computeChartVolumeAnalysis(
  candles: Candle[],
  ind: PaneIndicators | null
): ChartVolumeAnalysis | null {
  const n = candles.length;
  if (n < 20) return null;

  const k = n - 1;
  const rvolArr = ind?.rvol;
  const computeLocalRvol = (idx: number) => {
    const start = Math.max(0, idx - 20);
    let sum = 0;
    let cnt = 0;
    for (let j = start; j < idx; j++) {
      sum += candles[j].v;
      cnt++;
    }
    const avg = cnt > 0 ? sum / cnt : candles[idx].v;
    return avg > 1e-12 ? candles[idx].v / avg : 1;
  };

  const rvolNow = rvolArr ? rvolArr[k] : computeLocalRvol(k);
  const rvolTier: ChartVolumeAnalysis['rvolTier'] =
    rvolNow >= 1.8 ? 'Climax' : rvolNow >= 1.2 ? 'High' : rvolNow >= 0.75 ? 'Normal' : 'Dry';

  // Buy vs Sell volume pressure over last 20 bars
  const lookStart = Math.max(0, n - 20);
  let buySum = 0;
  let sellSum = 0;
  for (let i = lookStart; i < n; i++) {
    const bar = candles[i];
    const rng = bar.h - bar.l;
    const buyFrac =
      rng > 0
        ? Math.max(0.08, Math.min(0.92, (bar.c - bar.l) / rng))
        : bar.c >= bar.o
          ? 0.65
          : 0.35;
    buySum += bar.v * buyFrac;
    sellSum += bar.v * (1 - buyFrac);
  }
  const tot20 = Math.max(1e-9, buySum + sellSum);
  const buyVolPct = Math.round((buySum / tot20) * 100);
  const sellVolPct = 100 - buyVolPct;
  const netDelta20 = buySum - sellSum;

  // CVD trend & price/volume divergence across trailing 15 bars
  const cvdArr = ind?.cvd;
  const dStart = Math.max(0, k - 15);
  const priceChgPct =
    candles[dStart].c > 0 ? ((candles[k].c - candles[dStart].c) / candles[dStart].c) * 100 : 0;
  let cvdDelta = 0;
  if (cvdArr && cvdArr.length === n) {
    cvdDelta = cvdArr[k] - cvdArr[dStart];
  } else {
    cvdDelta = netDelta20;
  }

  let cvdTrend: ChartVolumeAnalysis['cvdTrend'] = cvdDelta >= 0 ? 'Rising' : 'Falling';
  if (priceChgPct < -0.35 && cvdDelta > 0) cvdTrend = 'Bull Div';
  else if (priceChgPct > 0.35 && cvdDelta < 0) cvdTrend = 'Bear Div';

  // Regime classification
  let regimeLabel: ChartVolumeAnalysis['regimeLabel'] = 'Accumulation';
  if (rvolNow >= 2.2) {
    regimeLabel = 'Climax Exhaustion';
  } else if (priceChgPct > 0.4 && cvdDelta >= 0 && rvolNow >= 1.1) {
    regimeLabel = 'Markup Expansion';
  } else if (priceChgPct < -0.4 && rvolNow < 0.85) {
    regimeLabel = 'Low-Vol Pullback';
  } else if (cvdTrend === 'Bear Div' || (priceChgPct < -0.3 && buyVolPct < 44)) {
    regimeLabel = 'Distribution';
  }

  // HVN / POC / LVN across trailing 100 bars (28 horizontal volume bins)
  const vpStart = Math.max(0, n - 100);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = vpStart; i < n; i++) {
    if (candles[i].l < lo) lo = candles[i].l;
    if (candles[i].h > hi) hi = candles[i].h;
  }
  if (!(hi > lo)) hi = lo + Math.max(1e-6, lo * 0.005);

  const B = 28;
  const step = (hi - lo) / B;
  const bins = new Array<number>(B).fill(0);
  for (let i = vpStart; i < n; i++) {
    const bar = candles[i];
    const b0 = Math.min(B - 1, Math.max(0, Math.floor((bar.l - lo) / step)));
    const b1 = Math.min(B - 1, Math.max(b0, Math.floor((bar.h - lo) / step)));
    const per = bar.v / (b1 - b0 + 1);
    for (let b = b0; b <= b1; b++) bins[b] += per;
  }

  let pocIdx = 0;
  for (let b = 1; b < B; b++) {
    if (bins[b] > bins[pocIdx]) pocIdx = b;
  }
  const pocPrice = lo + (pocIdx + 0.5) * step;

  // Top 2 distinct HVN peaks separated by >= 3 bins
  const rankedBins = bins
    .map((v, idx) => ({ idx, v }))
    .sort((a, b) => b.v - a.v);
  const hvnIndices: number[] = [];
  for (const item of rankedBins) {
    if (hvnIndices.every((hiIdx) => Math.abs(hiIdx - item.idx) >= 4)) {
      hvnIndices.push(item.idx);
      if (hvnIndices.length >= 2) break;
    }
  }
  const hvnPrices = hvnIndices.map((idx) => lo + (idx + 0.5) * step);

  // Key LVN (lowest-volume interior shelf between bin 3 and B - 4)
  let lvnIdx = -1;
  let minBinV = Infinity;
  for (let b = 3; b < B - 3; b++) {
    if (bins[b] < minBinV) {
      minBinV = bins[b];
      lvnIdx = b;
    }
  }
  const lvnPrice = lvnIdx >= 0 ? lo + (lvnIdx + 0.5) * step : null;

  // Volume Climax & Absorption bars in trailing 90 candles
  const climaxStart = Math.max(2, n - 90);
  const climaxBars: VolumeClimaxMarker[] = [];
  let climaxCount30 = 0;
  for (let i = climaxStart; i < n; i++) {
    const rv = rvolArr ? rvolArr[i] : computeLocalRvol(i);
    if (rv >= 1.8) {
      if (i >= n - 30) climaxCount30++;
      const bar = candles[i];
      const rng = Math.max(1e-9, bar.h - bar.l);
      const bodyFrac = Math.abs(bar.c - bar.o) / rng;
      const absorption = bodyFrac < 0.34;
      const bullish = bar.c >= bar.o;
      climaxBars.push({
        idx: i,
        price: bullish ? bar.l : bar.h,
        rvol: rv,
        bullish,
        absorption,
      });
    }
  }

  return {
    rvolNow,
    rvolTier,
    buyVolPct,
    sellVolPct,
    netDelta20,
    cvdTrend,
    regimeLabel,
    pocPrice,
    hvnPrices,
    lvnPrice,
    climaxBars: climaxBars.slice(-10),
    climaxCount30,
  };
}

/**
 * Draw HVN / LVN Liquidity Volume Shelves & Climax / Absorption Volume Bar Callouts on chart.
 */
export function drawChartVolumeOverlay(params: {
  ctx: CanvasRenderingContext2D;
  analysis: ChartVolumeAnalysis;
  i0: number;
  i1: number;
  xOf: (i: number) => number;
  yOf: (p: number) => number;
  plotLeftX: number;
  plotRightX: number;
  plotTopY: number;
  plotHeight: number;
  colors: QuantChartColors;
  formatPrice: (n: number) => string;
}) {
  const {
    ctx,
    analysis,
    i0,
    i1,
    xOf,
    yOf,
    plotLeftX,
    plotRightX,
    plotTopY,
    plotHeight,
    colors,
    formatPrice,
  } = params;

  ctx.save();
  ctx.font = '700 9px "JetBrains Mono", monospace';

  // 1. High Volume Nodes (HVN shelves) & Low Volume Node (LVN pocket)
  for (let h = 0; h < analysis.hvnPrices.length; h++) {
    const hp = analysis.hvnPrices[h];
    const y = yOf(hp);
    if (y < plotTopY + 8 || y > plotTopY + plotHeight - 8) continue;

    ctx.fillStyle = '#06b6d4';
    ctx.globalAlpha = 0.06;
    ctx.fillRect(plotLeftX, y - 4, Math.max(0, plotRightX - plotLeftX), 8);

    ctx.strokeStyle = '#06b6d4';
    ctx.globalAlpha = 0.52;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(plotLeftX, y);
    ctx.lineTo(plotRightX, y);
    ctx.stroke();
    ctx.setLineDash([]);

    const label = `HVN${h + 1} · ${formatPrice(hp)}`;
    const tw = ctx.measureText(label).width + 8;
    const bx = Math.max(plotLeftX + 2, plotRightX - tw - 6);
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = colors.bg;
    fillRoundedBadge(ctx, bx, y - 7, tw, 14, 3);
    ctx.fill();
    ctx.fillStyle = '#06b6d4';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + 4, y);
  }

  if (analysis.lvnPrice != null) {
    const yl = yOf(analysis.lvnPrice);
    if (yl >= plotTopY + 10 && yl <= plotTopY + plotHeight - 10) {
      ctx.strokeStyle = colors.acc;
      ctx.globalAlpha = 0.38;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(plotLeftX, yl);
      ctx.lineTo(plotRightX, yl);
      ctx.stroke();
      ctx.setLineDash([]);

      const label = `LVN Pocket · ${formatPrice(analysis.lvnPrice)}`;
      const tw = ctx.measureText(label).width + 8;
      const bx = Math.max(plotLeftX + 2, plotRightX - tw - 6);
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = colors.bg;
      fillRoundedBadge(ctx, bx, yl - 7, tw, 14, 3);
      ctx.fill();
      ctx.fillStyle = colors.acc;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + 4, yl);
    }
  }

  // 2. Climax & Absorption Volume Markers anchored to bars
  let lastLabeledX = -999;
  for (const m of analysis.climaxBars) {
    if (m.idx < i0 || m.idx > i1) continue;
    const x = xOf(m.idx);
    if (Math.abs(x - lastLabeledX) < 34) continue;
    lastLabeledX = x;

    const yBase = yOf(m.price);
    const col = m.absorption ? '#f59e0b' : m.bullish ? colors.up : colors.down;
    const tag = `${m.absorption ? 'ABS ' : 'VOL '}${m.rvol.toFixed(1)}×`;
    const tw = ctx.measureText(tag).width + 8;
    const bx = Math.max(plotLeftX + 2, Math.min(plotRightX - tw - 4, x - tw / 2));
    const byRaw = m.bullish ? yBase + 6 : yBase - 20;
    const by = Math.max(plotTopY + 4, Math.min(plotTopY + plotHeight - 18, byRaw));

    ctx.globalAlpha = 0.94;
    ctx.fillStyle = colors.bg;
    fillRoundedBadge(ctx, bx, by, tw, 14, 3);
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.72;
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.fillStyle = col;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, bx + 4, by + 7);
  }

  ctx.restore();
}


export interface PriceVolDivergenceSegment {
  i1: number;
  p1: number;
  i2: number;
  p2: number;
  bullish: boolean;
  hidden: boolean;
  driver: 'CVD' | 'OBV' | 'CVD+OBV' | 'VOL EXH';
  volChangePct: number;
  tag: string;
  detail: string;
}

export interface PriceVolDivergenceReport {
  segments: PriceVolDivergenceSegment[];
  spreadSigma: number;
  bias: 'bull' | 'bear' | 'neutral';
  statusLabel: string;
  summaryDetail: string;
  priceVolCorr: number;
}

/**
 * Detect Price vs Volume Divergences across CVD, OBV, and Swing Volume Participation
 * over trailing ~95 candles using 2-bar fractal swing highs and swing lows.
 */
export function detectPriceVolDivergences(
  candles: Candle[],
  ind: PaneIndicators | null
): PriceVolDivergenceReport {
  const n = candles.length;
  if (n < 24) {
    return {
      segments: [],
      spreadSigma: 0,
      bias: 'neutral',
      statusLabel: 'Insufficient Data',
      summaryDetail: 'Need at least 24 bars',
      priceVolCorr: 0,
    };
  }

  // Fallback local CVD & OBV if ind not passed
  const cvdArr =
    ind?.cvd && ind.cvd.length === n
      ? ind.cvd
      : (() => {
          const out = new Array<number>(n).fill(0);
          for (let i = 0; i < n; i++) {
            const b = candles[i];
            const rng = b.h - b.l;
            const clv = rng > 0 ? (2 * b.c - b.h - b.l) / rng : b.c >= b.o ? 0.5 : -0.5;
            out[i] = (i ? out[i - 1] : 0) + clv * b.v;
          }
          return out;
        })();

  const obvArr =
    ind?.obv && ind.obv.length === n
      ? ind.obv
      : (() => {
          const out = new Array<number>(n).fill(0);
          for (let i = 1; i < n; i++) {
            out[i] =
              out[i - 1] +
              (candles[i].c > candles[i - 1].c
                ? candles[i].v
                : candles[i].c < candles[i - 1].c
                  ? -candles[i].v
                  : 0);
          }
          return out;
        })();

  // Swing average volume helper (3-bar peak participation around bar idx)
  const swingVol = (idx: number) => {
    const a = Math.max(0, idx - 1);
    const b = Math.min(n - 1, idx + 1);
    let s = 0;
    let cnt = 0;
    for (let j = a; j <= b; j++) {
      s += candles[j].v;
      cnt++;
    }
    return cnt > 0 ? s / cnt : candles[idx].v;
  };

  // Current Price Z vs Blended Flow Z spread (sigma)
  let spreadSigma = ind?.pvDivScore && ind.pvDivScore.length === n ? ind.pvDivScore[n - 1] : 0;
  if (!ind?.pvDivScore || ind.pvDivScore.length !== n) {
    const win = Math.min(20, n);
    const s = n - win;
    let mP = 0;
    let mC = 0;
    let mO = 0;
    for (let i = s; i < n; i++) {
      mP += candles[i].c;
      mC += cvdArr[i];
      mO += obvArr[i];
    }
    mP /= win;
    mC /= win;
    mO /= win;
    let vP = 0;
    let vC = 0;
    let vO = 0;
    for (let i = s; i < n; i++) {
      vP += (candles[i].c - mP) ** 2;
      vC += (cvdArr[i] - mC) ** 2;
      vO += (obvArr[i] - mO) ** 2;
    }
    const sdP = Math.sqrt(vP / win);
    const sdC = Math.sqrt(vC / win);
    const sdO = Math.sqrt(vO / win);
    const pZ = sdP > 1e-12 ? (candles[n - 1].c - mP) / sdP : 0;
    const cZ = sdC > 1e-12 ? (cvdArr[n - 1] - mC) / sdC : 0;
    const oZ = sdO > 1e-12 ? (obvArr[n - 1] - mO) / sdO : 0;
    spreadSigma = Math.max(-4, Math.min(4, 0.6 * cZ + 0.4 * oZ - pZ));
  }

  // 20-bar Pearson correlation between close changes & CVD step delta
  const corrWin = Math.min(20, n - 1);
  const cStart = n - corrWin;
  const dP: number[] = [];
  const dF: number[] = [];
  for (let i = cStart; i < n; i++) {
    dP.push(candles[i - 1].c ? (candles[i].c - candles[i - 1].c) / candles[i - 1].c : 0);
    dF.push(cvdArr[i] - cvdArr[i - 1]);
  }
  const mDP = dP.reduce((a, b) => a + b, 0) / Math.max(1, dP.length);
  const mDF = dF.reduce((a, b) => a + b, 0) / Math.max(1, dF.length);
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < dP.length; i++) {
    const a = dP[i] - mDP;
    const b = dF[i] - mDF;
    num += a * b;
    denA += a * a;
    denB += b * b;
  }
  const priceVolCorr =
    denA > 1e-12 && denB > 1e-12 ? Math.max(-1, Math.min(1, num / Math.sqrt(denA * denB))) : 0;

  // Pivot scan
  const start = Math.max(2, n - 96);
  const pivotLows: number[] = [];
  const pivotHighs: number[] = [];
  for (let i = start; i <= n - 3; i++) {
    const c = candles[i];
    if (
      c.l <= candles[i - 1].l &&
      c.l <= candles[i - 2].l &&
      c.l <= candles[i + 1].l &&
      c.l <= candles[i + 2].l
    ) {
      pivotLows.push(i);
    }
    if (
      c.h >= candles[i - 1].h &&
      c.h >= candles[i - 2].h &&
      c.h >= candles[i + 1].h &&
      c.h >= candles[i + 2].h
    ) {
      pivotHighs.push(i);
    }
  }

  // Span std scales for significant OBV/CVD divergence threshold
  let cMin = Infinity;
  let cMax = -Infinity;
  let oMin = Infinity;
  let oMax = -Infinity;
  for (let i = Math.max(0, n - 96); i < n; i++) {
    if (cvdArr[i] < cMin) cMin = cvdArr[i];
    if (cvdArr[i] > cMax) cMax = cvdArr[i];
    if (obvArr[i] < oMin) oMin = obvArr[i];
    if (obvArr[i] > oMax) oMax = obvArr[i];
  }
  const cvdThresh = Math.max(1e-9, (cMax - cMin) * 0.035);
  const obvThresh = Math.max(1e-9, (oMax - oMin) * 0.035);

  const raw: PriceVolDivergenceSegment[] = [];

  for (let idx = Math.max(1, pivotLows.length - 4); idx < pivotLows.length; idx++) {
    const i1 = pivotLows[idx - 1];
    const i2 = pivotLows[idx];
    if (i2 - i1 < 4 || i2 - i1 > 36) continue;
    const p1 = candles[i1].l;
    const p2 = candles[i2].l;
    const priceLL = p2 < p1 * 0.9993;
    const priceHL = p2 > p1 * 1.0007;

    const cvdHL = cvdArr[i2] > cvdArr[i1] + cvdThresh;
    const obvHL = obvArr[i2] > obvArr[i1] + obvThresh;
    const cvdLL = cvdArr[i2] < cvdArr[i1] - cvdThresh;
    const obvLL = obvArr[i2] < obvArr[i1] - obvThresh;

    const v1 = swingVol(i1);
    const v2 = swingVol(i2);
    const volChg = v1 > 1e-9 ? ((v2 - v1) / v1) * 100 : 0;

    if (priceLL && (cvdHL || obvHL)) {
      const driver = cvdHL && obvHL ? 'CVD+OBV' : cvdHL ? 'CVD' : 'OBV';
      raw.push({
        i1,
        p1,
        i2,
        p2,
        bullish: true,
        hidden: false,
        driver,
        volChangePct: volChg,
        tag: `PV BULL (${driver})`,
        detail: `Lower price low vs higher ${driver}`,
      });
    } else if (priceLL && volChg <= -20) {
      raw.push({
        i1,
        p1,
        i2,
        p2,
        bullish: true,
        hidden: false,
        driver: 'VOL EXH',
        volChangePct: volChg,
        tag: `VOL EXH▲ (${volChg.toFixed(0)}%)`,
        detail: `New low on ${Math.abs(volChg).toFixed(0)}% lower sell volume`,
      });
    } else if (priceHL && (cvdLL || obvLL)) {
      const driver = cvdLL && obvLL ? 'CVD+OBV' : cvdLL ? 'CVD' : 'OBV';
      raw.push({
        i1,
        p1,
        i2,
        p2,
        bullish: true,
        hidden: true,
        driver,
        volChangePct: volChg,
        tag: `HID PV▲ (${driver})`,
        detail: `Higher low holding while ${driver} washed out`,
      });
    }
  }

  for (let idx = Math.max(1, pivotHighs.length - 4); idx < pivotHighs.length; idx++) {
    const i1 = pivotHighs[idx - 1];
    const i2 = pivotHighs[idx];
    if (i2 - i1 < 4 || i2 - i1 > 36) continue;
    const p1 = candles[i1].h;
    const p2 = candles[i2].h;
    const priceHH = p2 > p1 * 1.0007;
    const priceLH = p2 < p1 * 0.9993;

    const cvdLH = cvdArr[i2] < cvdArr[i1] - cvdThresh;
    const obvLH = obvArr[i2] < obvArr[i1] - obvThresh;
    const cvdHH = cvdArr[i2] > cvdArr[i1] + cvdThresh;
    const obvHH = obvArr[i2] > obvArr[i1] + obvThresh;

    const v1 = swingVol(i1);
    const v2 = swingVol(i2);
    const volChg = v1 > 1e-9 ? ((v2 - v1) / v1) * 100 : 0;

    if (priceHH && (cvdLH || obvLH)) {
      const driver = cvdLH && obvLH ? 'CVD+OBV' : cvdLH ? 'CVD' : 'OBV';
      raw.push({
        i1,
        p1,
        i2,
        p2,
        bullish: false,
        hidden: false,
        driver,
        volChangePct: volChg,
        tag: `PV BEAR (${driver})`,
        detail: `Higher price high vs weaker ${driver}`,
      });
    } else if (priceHH && volChg <= -20) {
      raw.push({
        i1,
        p1,
        i2,
        p2,
        bullish: false,
        hidden: false,
        driver: 'VOL EXH',
        volChangePct: volChg,
        tag: `VOL EXH▼ (${volChg.toFixed(0)}%)`,
        detail: `New high on ${Math.abs(volChg).toFixed(0)}% lower buy volume`,
      });
    } else if (priceLH && (cvdHH || obvHH)) {
      const driver = cvdHH && obvHH ? 'CVD+OBV' : cvdHH ? 'CVD' : 'OBV';
      raw.push({
        i1,
        p1,
        i2,
        p2,
        bullish: false,
        hidden: true,
        driver,
        volChangePct: volChg,
        tag: `HID PV▼ (${driver})`,
        detail: `Lower high stalling despite ${driver} push`,
      });
    }
  }

  const segments = raw.sort((a, b) => a.i2 - b.i2).slice(-4);
  const latest = segments[segments.length - 1];
  const recent = latest && n - 1 - latest.i2 <= 22;

  let bias: 'bull' | 'bear' | 'neutral' = 'neutral';
  let statusLabel = 'Price-Vol Aligned';
  let summaryDetail = 'Volume flow confirming price swings';

  if (spreadSigma >= 1.25 || (recent && latest.bullish)) {
    bias = 'bull';
    statusLabel =
      recent && latest.bullish
        ? latest.hidden
          ? 'Hidden Bull PV Div'
          : latest.driver === 'VOL EXH'
            ? 'Sell Vol Exhaustion'
            : 'Bullish Accumulation'
        : 'Flow Leading Up';
    summaryDetail =
      recent && latest.bullish
        ? latest.detail
        : `Volume flow +${spreadSigma.toFixed(2)}σ stronger than price`;
  } else if (spreadSigma <= -1.25 || (recent && !latest.bullish)) {
    bias = 'bear';
    statusLabel =
      recent && !latest.bullish
        ? latest.hidden
          ? 'Hidden Bear PV Div'
          : latest.driver === 'VOL EXH'
            ? 'Buy Vol Exhaustion'
            : 'Bearish Distribution'
        : 'Price Outpacing Vol';
    summaryDetail =
      recent && !latest.bullish
        ? latest.detail
        : `Price stretched ${spreadSigma.toFixed(2)}σ ahead of volume flow`;
  } else if (priceVolCorr < 0.15) {
    statusLabel = 'Low Correlation';
    summaryDetail = 'Mixed volume participation vs returns';
  }

  return {
    segments,
    spreadSigma,
    bias,
    statusLabel,
    summaryDetail,
    priceVolCorr,
  };
}

/**
 * Draw Price vs Volume (CVD / OBV / Volume Exhaustion) Divergence Lines & Diamond Markers on chart.
 */
export function drawPriceVolDivergenceOverlay(params: {
  ctx: CanvasRenderingContext2D;
  segments: PriceVolDivergenceSegment[];
  i0: number;
  i1: number;
  xOf: (i: number) => number;
  yOf: (p: number) => number;
  plotLeftX: number;
  plotRightX: number;
  plotTopY: number;
  plotHeight: number;
  colors: QuantChartColors;
}) {
  const {
    ctx,
    segments,
    i0,
    i1,
    xOf,
    yOf,
    plotLeftX,
    plotRightX,
    plotTopY,
    plotHeight,
    colors,
  } = params;
  if (!segments.length) return;

  ctx.save();
  ctx.font = '700 9.5px "JetBrains Mono", monospace';

  for (const seg of segments) {
    if (seg.i2 < i0 - 2 || seg.i1 > i1 + 2) continue;
    const x1 = xOf(seg.i1);
    const y1 = yOf(seg.p1);
    const x2 = xOf(seg.i2);
    const y2 = yOf(seg.p2);
    const col =
      seg.driver === 'VOL EXH' ? '#f59e0b' : seg.bullish ? '#06b6d4' : '#f43f5e';

    // Connecting trendline between price pivots
    ctx.strokeStyle = col;
    ctx.lineWidth = seg.hidden ? 1.35 : 1.85;
    ctx.globalAlpha = 0.88;
    ctx.setLineDash(seg.hidden ? [2, 3] : [6, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Diamond pivot markers to distinguish cleanly from RSI/MACD circles
    for (const [px, py] of [
      [x1, y1],
      [x2, y2],
    ]) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = colors.bg;
      ctx.fillRect(-3.2, -3.2, 6.4, 6.4);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.6;
      ctx.strokeRect(-3.2, -3.2, 6.4, 6.4);
      ctx.restore();
    }

    const labelW = ctx.measureText(seg.tag).width + 10;
    const bx = Math.max(plotLeftX + 2, Math.min(plotRightX - labelW - 4, x2 - labelW / 2));
    // Stagger vertically slightly further than RSI/MACD badges to avoid visual collisions
    const byRaw = seg.bullish ? y2 + 24 : y2 - 40;
    const by = Math.max(plotTopY + 4, Math.min(plotTopY + plotHeight - 20, byRaw));

    ctx.globalAlpha = 0.94;
    ctx.fillStyle = colors.bg;
    fillRoundedBadge(ctx, bx, by, labelW, 16, 4);
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.78;
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.fillStyle = col;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(seg.tag, bx + 5, by + 8);
  }

  ctx.restore();
}
