import { clamp } from './format';

export interface InsideAxisColors {
  bg: string;
  line: string;
  mute: string;
  tx: string;
  up: string;
  down: string;
  acc?: string;
}

export interface InsideAxisLayout {
  axisWidth: number;
  pMin: number;
  pMax: number;
  ticks: number[];
}

export interface AxisLevelBadge {
  price: number;
  color: string;
  tag?: string;
  label?: string;
}

export function resolveSafeAxisStep(
  rawStep: number | undefined,
  refPrice: number | null | undefined
): number | undefined {
  if (!rawStep || !Number.isFinite(rawStep) || rawStep <= 0) return undefined;
  if (!refPrice || !Number.isFinite(refPrice) || refPrice <= 0) return rawStep;
  if (rawStep >= refPrice * 0.5 || rawStep < refPrice * 1e-5) return undefined;
  return rawStep;
}

export function resolveSafeAxisSpan(
  rawSpan: number | undefined,
  refPrice: number | null | undefined
): number {
  if (!rawSpan || !Number.isFinite(rawSpan) || rawSpan <= 0) return 0;
  if (!refPrice || !Number.isFinite(refPrice) || refPrice <= 0) return rawSpan;
  if (rawSpan >= refPrice * 2 || rawSpan < refPrice * 1e-4) return 0;
  return rawSpan;
}

export function computeNicePriceTicks(
  pMin: number,
  pMax: number,
  maxTicks = 7,
  fixedStep?: number
): number[] {
  const span = pMax - pMin;
  if (!Number.isFinite(span) || span <= 0) return [];

  let step = 0;
  if (fixedStep && Number.isFinite(fixedStep) && fixedStep > 0) {
    step = fixedStep;
    const multipliers = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
    for (const m of multipliers) {
      const cand = fixedStep * m;
      if (span / cand <= 16) {
        step = cand;
        break;
      }
      step = cand;
    }
  } else {
    const count = Math.max(2, maxTicks);
    const rawStep = span / count;
    const pow10 = Math.pow(10, Math.floor(Math.log10(rawStep)));
    if (!Number.isFinite(pow10) || pow10 <= 0) return [];
    const frac = rawStep / pow10;
    const mult = frac <= 1.2 ? 1 : frac <= 2.4 ? 2 : frac <= 5.5 ? 5 : 10;
    step = mult * pow10;
  }

  if (!Number.isFinite(step) || step <= 0) return [];

  const first = Math.ceil((pMin - step * 1e-9) / step) * step;
  const out: number[] = [];
  const guardLimit = 32;
  for (let i = 0; i < guardLimit; i++) {
    const val = first + i * step;
    if (val > pMax + step * 1e-6) break;
    const clean = Math.abs(val) < step * 1e-9 ? 0 : Number(val.toPrecision(12));
    out.push(clean);
  }
  return out;
}

export function drawLeftAxisGridLines(params: {
  ctx: CanvasRenderingContext2D;
  plotLeftX?: number;
  plotRightX: number;
  plotHeight: number;
  ticks: number[];
  series: { priceToCoordinate: (p: number) => number | null };
  gridColor: string;
}): void {
  const { ctx, plotLeftX = 0, plotRightX, plotHeight, ticks, series, gridColor } = params;
  if (!ticks.length || plotRightX <= plotLeftX) return;
  ctx.save();
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  for (const t of ticks) {
    const y = series.priceToCoordinate(t);
    if (y == null || !Number.isFinite(y) || y < 2 || y > plotHeight - 2) continue;
    const yy = Math.round(y) + 0.5;
    ctx.moveTo(plotLeftX, yy);
    ctx.lineTo(plotRightX, yy);
  }
  ctx.stroke();
  ctx.restore();
}

function rgbaHex(col: string, a: number): string {
  let c = String(col).trim();
  if (c[0] !== '#') return c;
  if (c.length === 4) {
    c = '#' + [...c.slice(1)].map((x) => x + x).join('');
  }
  const n = parseInt(c.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function measureInsideLeftAxis(params: {
  ctx: CanvasRenderingContext2D;
  plotHeight: number;
  series: { coordinateToPrice: (y: number) => number | null };
  currentPrice: number | null;
  hoverPrice: number | null;
  formatPrice: (p: number) => string;
  explicitLevels?: number[];
  badgePrices?: number[];
  levelBadges?: AxisLevelBadge[];
  maxTicks?: number;
  fixedStep?: number;
}): InsideAxisLayout {
  const {
    ctx,
    plotHeight,
    series,
    currentPrice,
    hoverPrice,
    formatPrice,
    explicitLevels,
    badgePrices,
    levelBadges,
    maxTicks = 7,
    fixedStep,
  } = params;

  const topP = series.coordinateToPrice(10);
  const botP = series.coordinateToPrice(Math.max(12, plotHeight - 10));
  if (topP == null || botP == null || !Number.isFinite(topP) || !Number.isFinite(botP)) {
    const fallbackW =
      currentPrice != null && Number.isFinite(currentPrice)
        ? Math.ceil(ctx.measureText(formatPrice(currentPrice)).width + 18)
        : 60;
    return {
      axisWidth: clamp(fallbackW, 58, 126),
      pMin: 0,
      pMax: 0,
      ticks: explicitLevels && explicitLevels.length ? explicitLevels : [],
    };
  }

  const pMin = Math.min(topP, botP);
  const pMax = Math.max(topP, botP);
  const safeStep = resolveSafeAxisStep(fixedStep, currentPrice ?? (pMin + pMax) / 2);
  const ticks =
    explicitLevels && explicitLevels.length > 0
      ? explicitLevels.filter((v) => Number.isFinite(v) && v >= pMin && v <= pMax)
      : computeNicePriceTicks(pMin, pMax, maxTicks, safeStep);

  ctx.save();
  ctx.font = '600 10px "JetBrains Mono", monospace';
  let maxTextW = 36;
  for (const t of ticks) {
    const w = ctx.measureText(formatPrice(t)).width;
    if (w > maxTextW) maxTextW = w;
  }
  if (levelBadges && levelBadges.length) {
    for (const lb of levelBadges) {
      if (!Number.isFinite(lb.price)) continue;
      const text = lb.label || (lb.tag ? `${lb.tag} ${formatPrice(lb.price)}` : formatPrice(lb.price));
      const w = ctx.measureText(text).width;
      if (w > maxTextW) maxTextW = w;
    }
  } else if (badgePrices && badgePrices.length) {
    for (const bp of badgePrices) {
      if (!Number.isFinite(bp)) continue;
      const w = ctx.measureText(formatPrice(bp)).width;
      if (w > maxTextW) maxTextW = w;
    }
  }
  if (currentPrice != null && Number.isFinite(currentPrice)) {
    const w = ctx.measureText(formatPrice(currentPrice)).width;
    if (w > maxTextW) maxTextW = w;
  }
  if (hoverPrice != null && Number.isFinite(hoverPrice)) {
    const w = ctx.measureText(formatPrice(hoverPrice)).width;
    if (w > maxTextW) maxTextW = w;
  }
  ctx.restore();

  return {
    axisWidth: clamp(Math.ceil(maxTextW + 18), 58, 128),
    pMin,
    pMax,
    ticks,
  };
}

export function drawInsideLeftAxis(params: {
  ctx: CanvasRenderingContext2D;
  plotHeight: number;
  series: {
    priceToCoordinate: (p: number) => number | null;
    coordinateToPrice: (y: number) => number | null;
  };
  currentPrice: number | null;
  isUp: boolean;
  hoverY: number | null;
  formatPrice: (p: number) => string;
  colors: InsideAxisColors;
  layout?: InsideAxisLayout;
  explicitLevels?: number[];
  levelBadges?: AxisLevelBadge[];
  maxTicks?: number;
  fixedStep?: number;
}): InsideAxisLayout {
  const {
    ctx,
    plotHeight,
    series,
    currentPrice,
    isUp,
    hoverY,
    formatPrice,
    colors,
    explicitLevels,
    levelBadges,
    maxTicks = 7,
    fixedStep,
  } = params;

  const hoverPrice =
    hoverY != null && hoverY >= 0 && hoverY <= plotHeight
      ? series.coordinateToPrice(hoverY)
      : null;

  const layout =
    params.layout ??
    measureInsideLeftAxis({
      ctx,
      plotHeight,
      series,
      currentPrice,
      hoverPrice: hoverPrice != null && Number.isFinite(hoverPrice) ? hoverPrice : null,
      formatPrice,
      explicitLevels,
      levelBadges,
      badgePrices: levelBadges?.map((b) => b.price),
      maxTicks,
      fixedStep,
    });

  ctx.save();

  // Left vertical axis hairline inside the plot border
  ctx.strokeStyle = rgbaHex(colors.line, 0.9);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0.5, 0);
  ctx.lineTo(0.5, plotHeight);
  ctx.stroke();

  const liveYRaw =
    currentPrice != null && Number.isFinite(currentPrice)
      ? series.priceToCoordinate(currentPrice)
      : null;
  const liveY =
    liveYRaw != null && Number.isFinite(liveYRaw)
      ? clamp(liveYRaw, 9, Math.max(9, plotHeight - 9))
      : null;

  const hy =
    hoverY != null &&
    hoverPrice != null &&
    Number.isFinite(hoverPrice) &&
    hoverY >= 2 &&
    hoverY <= plotHeight - 2
      ? clamp(hoverY, 9, Math.max(9, plotHeight - 9))
      : null;

  const resolvedBadges: { y: number; by: number; txt: string; color: string }[] = [];
  if (levelBadges && levelBadges.length) {
    const pillH = 15;
    const items = levelBadges
      .filter((lb) => Number.isFinite(lb.price))
      .map((lb) => {
        const yRaw = series.priceToCoordinate(lb.price);
        const txt = lb.label || (lb.tag ? `${lb.tag} ${formatPrice(lb.price)}` : formatPrice(lb.price));
        return { lb, yRaw, txt };
      })
      .filter((item) => item.yRaw != null && Number.isFinite(item.yRaw) && item.yRaw! >= 2 && item.yRaw! <= plotHeight - 2)
      .sort((a, b) => a.yRaw! - b.yRaw!);

    for (const item of items) {
      const yRaw = item.yRaw!;
      let by = clamp(yRaw - pillH / 2, 2, Math.max(2, plotHeight - pillH - 2));
      for (let stepTry = 0; stepTry < 14; stepTry++) {
        const hit = resolvedBadges.some((b) => !(by + pillH + 2 < b.by || by - 2 > b.by + pillH));
        if (!hit) break;
        const dir = stepTry % 2 === 0 ? 1 : -1;
        const step = Math.floor(stepTry / 2) + 1;
        by = clamp(yRaw - pillH / 2 + dir * step * (pillH + 2), 2, Math.max(2, plotHeight - pillH - 2));
      }
      resolvedBadges.push({
        y: yRaw,
        by,
        txt: item.txt,
        color: item.lb.color,
      });
    }
  }

  const livePillH = 16;
  let liveBy =
    liveY != null && currentPrice != null && Number.isFinite(currentPrice)
      ? clamp(liveY - livePillH / 2, 2, Math.max(2, plotHeight - livePillH - 2))
      : null;

  // Anti-collision: Ensure live price pill and reference level badges are both visible
  if (liveBy != null && liveY != null) {
    for (let stepTry = 0; stepTry < 10; stepTry++) {
      const hit = resolvedBadges.some((b) => !(liveBy! + livePillH + 2 < b.by || liveBy! - 2 > b.by + 15));
      if (!hit) break;
      const dir = stepTry % 2 === 0 ? 1 : -1;
      const step = Math.floor(stepTry / 2) + 1;
      liveBy = clamp((liveY - livePillH / 2) + dir * step * (livePillH + 2), 2, Math.max(2, plotHeight - livePillH - 2));
    }
  }

  // Draw nice scale price ticks inside left edge of chart area
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const bh = 15;
  for (const t of layout.ticks) {
    const y = series.priceToCoordinate(t);
    if (y == null || !Number.isFinite(y) || y < 10 || y > plotHeight - 10) continue;

    // Small axis notch tick on the left border
    ctx.strokeStyle = rgbaHex(colors.mute, 0.55);
    ctx.beginPath();
    ctx.moveTo(0, Math.round(y) + 0.5);
    ctx.lineTo(4, Math.round(y) + 0.5);
    ctx.stroke();

    // Avoid overlapping with live price pill, hover price pill, or color-coded line value pills
    if (liveBy != null && Math.abs(y - (liveBy + livePillH / 2)) < 16) continue;
    if (hy != null && Math.abs(y - hy) < 17) continue;
    if (resolvedBadges.some((b) => Math.abs(y - (b.by + bh / 2)) < 16)) continue;

    const label = formatPrice(t);
    const tw = Math.ceil(ctx.measureText(label).width + 8);
    const by = clamp(y - bh / 2, 2, Math.max(2, plotHeight - bh - 2));

    ctx.beginPath();
    ctx.roundRect(5, by, tw, bh, 3);
    ctx.fillStyle = rgbaHex(colors.bg, 0.78);
    ctx.fill();

    ctx.fillStyle = colors.mute;
    ctx.fillText(label, 9, by + bh / 2 + 0.5);
  }

  // Draw color-coded reference line value badges on the left vertical axis (on top of axis price labels)
  if (resolvedBadges.length) {
    const pillH = 15;
    ctx.font = '800 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const rb of resolvedBadges) {
      const tw = Math.ceil(ctx.measureText(rb.txt).width + 9);
      ctx.beginPath();
      ctx.roundRect(4, rb.by, tw, pillH, 3);
      ctx.fillStyle = rgbaHex(colors.bg, 0.96);
      ctx.fill();
      ctx.strokeStyle = rgbaHex(rb.color, 0.95);
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.fillStyle = rb.color;
      ctx.fillText(rb.txt, 8.5, rb.by + pillH / 2 + 0.5);
    }
    ctx.lineWidth = 1;
  }

  // Draw live current price pill inside the left vertical axis
  if (liveBy != null && currentPrice != null && Number.isFinite(currentPrice)) {
    const txt = formatPrice(currentPrice);
    ctx.font = '700 10px "JetBrains Mono", monospace';
    const tw = Math.ceil(ctx.measureText(txt).width + 10);
    const pillCol = isUp ? colors.up : colors.down;

    ctx.beginPath();
    ctx.roundRect(4, liveBy, tw, livePillH, 3);
    ctx.fillStyle = pillCol;
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, 9, liveBy + livePillH / 2 + 0.5);
  }

  // Draw crosshair hover price pill inside the left vertical axis
  if (hy != null && hoverPrice != null && Number.isFinite(hoverPrice)) {
    const txt = formatPrice(hoverPrice);
    ctx.font = '700 10px "JetBrains Mono", monospace';
    const tw = Math.ceil(ctx.measureText(txt).width + 10);
    const pillH = 16;
    const by = clamp(hy - pillH / 2, 2, Math.max(2, plotHeight - pillH - 2));

    ctx.beginPath();
    ctx.roundRect(4, by, tw, pillH, 3);
    ctx.fillStyle = colors.tx;
    ctx.fill();
    ctx.strokeStyle = rgbaHex(colors.bg, 0.5);
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = colors.bg;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, 9, by + pillH / 2 + 0.5);
  }

  ctx.restore();
  return layout;
}

export interface CanvasRectBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function drawCurrentPricePositionTag(params: {
  ctx: CanvasRenderingContext2D;
  yCur: number | null;
  leftAnchorX: number;
  plotRightX: number;
  plotTopY: number;
  plotHeight: number;
  sideTag: string;
  qtyText: string;
  returnText: string;
  compactReturnText: string;
  netSide: 'LONG' | 'SHORT' | 'FLAT';
  isProfit: boolean;
  colors: InsideAxisColors;
  occupiedBoxes?: CanvasRectBox[];
  compact?: boolean;
}): void {
  const {
    ctx,
    yCur,
    leftAnchorX,
    plotRightX,
    plotTopY,
    plotHeight,
    sideTag,
    qtyText,
    returnText,
    compactReturnText,
    netSide,
    isProfit,
    colors,
    occupiedBoxes = [],
    compact = false,
  } = params;

  if (yCur == null || !Number.isFinite(yCur)) return;
  if (yCur < plotTopY + 1 || yCur > plotTopY + plotHeight - 1) return;

  const rightMargin = compact ? 4 : 6;
  const maxRightX = plotRightX - rightMargin;
  const availW = maxRightX - leftAnchorX;
  if (availW < 42) return;

  const sideColor =
    netSide === 'LONG' ? colors.up : netSide === 'SHORT' ? colors.down : '#f59e0b';
  const retColor = isProfit ? colors.up : colors.down;

  const bh = compact ? 16 : 18;
  const minBy = plotTopY + 3;
  const maxBy = Math.max(minBy, plotTopY + plotHeight - bh - 3);
  const by = Math.round(clamp(yCur - bh / 2, minBy, maxBy));
  const bx = Math.round(leftAnchorX);

  const hitsObstacle = (w: number): boolean => {
    if (bx + w > maxRightX) return true;
    const x0 = bx - 2;
    const x1 = bx + w + 2;
    const y0 = by - 2;
    const y1 = by + bh + 2;
    return occupiedBoxes.some((b) => !(x1 < b.x0 || x0 > b.x1 || y1 < b.y0 || y0 > b.y1));
  };

  const sideFont = compact
    ? '700 9px "JetBrains Mono", monospace'
    : '700 10px "JetBrains Mono", monospace';
  const retFont = compact
    ? '700 9.5px "JetBrains Mono", monospace'
    : '700 10px "JetBrains Mono", monospace';

  ctx.save();

  const padX = compact ? 6 : 7;
  const divGap = compact ? 8 : 10;
  const accentBarW = 3;

  ctx.font = sideFont;
  const leftLabel = `${sideTag} ${qtyText}`;
  const leftW = Math.ceil(ctx.measureText(leftLabel).width);

  ctx.font = retFont;
  const retW = Math.ceil(ctx.measureText(returnText).width);
  const compactRetW = Math.ceil(ctx.measureText(compactReturnText).width);

  const fullW = accentBarW + padX + leftW + divGap + retW + padX;
  const retOnlyW = accentBarW + padX + retW + padX;
  const compactRetOnlyW = accentBarW + padX + compactRetW + padX;

  const fullOverlaps = hitsObstacle(fullW);
  const returnOnlyOverlaps = hitsObstacle(retOnlyW);

  let mode: 'full' | 'return' | 'compactReturn' = 'full';
  let totalW = fullW;
  let rightLabel = returnText;

  if (fullOverlaps) {
    if (!returnOnlyOverlaps || retOnlyW <= availW) {
      mode = 'return';
      totalW = retOnlyW;
      rightLabel = returnText;
      if (returnOnlyOverlaps && compactRetOnlyW <= availW) {
        mode = 'compactReturn';
        totalW = compactRetOnlyW;
        rightLabel = compactReturnText;
      }
    } else if (compactRetOnlyW <= availW) {
      mode = 'compactReturn';
      totalW = compactRetOnlyW;
      rightLabel = compactReturnText;
    } else {
      ctx.restore();
      return;
    }
  }

  // Crisp single-elevation badge sitting directly on the left side of the current price line
  ctx.beginPath();
  ctx.roundRect(bx, by, totalW, bh, 3.5);
  ctx.fillStyle = rgbaHex(colors.bg, 0.96);
  ctx.fill();
  ctx.strokeStyle = rgbaHex(retColor, 0.92);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Left direction accent bar inside pill
  ctx.beginPath();
  ctx.roundRect(bx + 1, by + 1, accentBarW, bh - 2, [2.5, 0, 0, 2.5]);
  ctx.fillStyle = sideColor;
  ctx.fill();

  const textMidY = by + bh / 2 + 0.5;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  if (mode === 'full') {
    const leftTextX = bx + accentBarW + padX;
    ctx.font = sideFont;
    ctx.fillStyle = colors.tx;
    ctx.fillText(leftLabel, leftTextX, textMidY);

    const divX = leftTextX + leftW + Math.floor(divGap / 2) + 0.5;
    ctx.strokeStyle = rgbaHex(colors.line, 0.9);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(divX, by + 3.5);
    ctx.lineTo(divX, by + bh - 3.5);
    ctx.stroke();

    ctx.font = retFont;
    ctx.fillStyle = retColor;
    ctx.fillText(rightLabel, leftTextX + leftW + divGap, textMidY);
  } else {
    ctx.font = retFont;
    ctx.fillStyle = retColor;
    ctx.fillText(rightLabel, bx + accentBarW + padX, textMidY);
  }

  ctx.restore();
}

