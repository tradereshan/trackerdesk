import { Candle, ForexCalendarEvent } from '../types';
import { clamp } from './format';
import { estimateCandleDurationMs } from './marketSessions';
import { formatMacroCountdown } from '../services/macroCalendar';

function rgbaHex(hex: string, alpha: number): string {
  let c = hex.trim();
  if (!c.startsWith('#')) return c;
  if (c.length === 4) {
    c = '#' + [...c.slice(1)].map((x) => x + x).join('');
  }
  const n = parseInt(c.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function findBarIndexForEpoch(candles: Candle[], targetMs: number, barMs: number): number | null {
  const n = candles.length;
  if (!n) return null;
  if (targetMs < candles[0].t || targetMs > candles[n - 1].t + barMs) return null;

  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (candles[mid].t <= targetMs) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function shortenEventTitle(title: string): string {
  const t = title.trim();
  if (/non-farm|nonfarm/i.test(t)) return 'NFP';
  if (/fomc.*statement|federal funds rate/i.test(t)) return 'FOMC';
  if (/fomc.*minutes/i.test(t)) return 'FOMC Min';
  if (/press conference/i.test(t)) return 'Press Conf';
  if (/core cpi/i.test(t)) return 'Core CPI';
  if (/\bcpi\b/i.test(t)) return 'CPI';
  if (/core pce/i.test(t)) return 'Core PCE';
  if (/\bpce\b/i.test(t)) return 'PCE';
  if (/core ppi/i.test(t)) return 'Core PPI';
  if (/\bppi\b/i.test(t)) return 'PPI';
  if (/unemployment/i.test(t)) return 'Unemp';
  if (/retail sales/i.test(t)) return 'Retail';
  if (/\bgdp\b/i.test(t)) return 'GDP';
  if (/interest rate|cash rate|official bank rate|main refinancing|policy rate|repo rate/i.test(t))
    return 'Rate Dec';
  if (/ism manufacturing/i.test(t)) return 'ISM Mfg';
  if (/ism services/i.test(t)) return 'ISM Svc';
  if (/flash manufacturing/i.test(t)) return 'PMI Mfg';
  if (/adp non-farm/i.test(t)) return 'ADP';
  if (/jolts/i.test(t)) return 'JOLTS';
  if (t.length <= 13) return t;
  return t.slice(0, 12).trimEnd() + '…';
}

export interface DrawMacroEventOverlayParams {
  ctx: CanvasRenderingContext2D;
  candles: Candle[];
  tf: string;
  visibleFromIdx: number;
  visibleToIdx: number;
  slotPx: number;
  plotLeftX: number;
  plotRightX: number;
  plotTopY: number;
  axisTopY: number;
  xOfLogical: (idx: number) => number;
  events: ForexCalendarEvent[];
  theme: 'slate' | 'paper';
  bgColor: string;
  textColor: string;
  mutedColor: string;
  pointerX?: number | null;
  pointerY?: number | null;
  compact?: boolean;
  nowMs?: number;
}

interface PinCluster {
  x: number;
  events: ForexCalendarEvent[];
  isUpcoming: boolean;
}

export function drawMacroEventOverlay({
  ctx,
  candles,
  tf,
  visibleFromIdx,
  visibleToIdx,
  slotPx,
  plotLeftX,
  plotRightX,
  plotTopY,
  axisTopY,
  xOfLogical,
  events,
  theme,
  bgColor,
  textColor,
  mutedColor,
  pointerX = null,
  pointerY = null,
  compact = false,
  nowMs = Date.now(),
}: DrawMacroEventOverlayParams): void {
  const n = candles.length;
  if (n < 2 || !events.length || plotRightX - plotLeftX < 80) return;

  const barMs = Math.max(60_000, estimateCandleDurationMs(tf, candles));
  const i0 = clamp(Math.floor(visibleFromIdx), 0, n - 1);
  const i1 = clamp(Math.ceil(visibleToIdx), 0, n - 1);
  const tVisMin = candles[i0].t - barMs;
  const tVisMax = candles[i1].t + barMs;

  const rawPins: { x: number; ev: ForexCalendarEvent }[] = [];
  for (const ev of events) {
    if (ev.impact !== 'High') continue;
    if (ev.epoch < tVisMin || ev.epoch > tVisMax) continue;
    const idx = findBarIndexForEpoch(candles, ev.epoch, barMs);
    if (idx == null) continue;
    const baseX = xOfLogical(idx);
    if (!Number.isFinite(baseX)) continue;
    const barStart = candles[idx].t;
    const nextBarStart = idx + 1 < n ? candles[idx + 1].t : barStart + barMs;
    const span = Math.max(1000, Math.min(barMs * 1.5, nextBarStart - barStart));
    const frac = clamp((ev.epoch - barStart) / span, 0, 1);
    const x = baseX + (frac - 0.5) * slotPx;
    if (x < plotLeftX + 2 || x > plotRightX - 2) continue;
    rawPins.push({ x, ev });
  }

  if (!rawPins.length) return;

  rawPins.sort((a, b) => a.x - b.x || a.ev.epoch - b.ev.epoch);
  const clusters: PinCluster[] = [];
  for (const item of rawPins) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(item.x - last.x) <= 10) {
      last.events.push(item.ev);
      if (item.ev.epoch > nowMs) last.isUpcoming = true;
    } else {
      clusters.push({
        x: item.x,
        events: [item.ev],
        isUpcoming: item.ev.epoch > nowMs,
      });
    }
  }

  const lineCol = theme === 'slate' ? '#fb7185' : '#e11d48';
  const upcomingCol = theme === 'slate' ? '#f59e0b' : '#d97706';

  ctx.save();
  ctx.beginPath();
  ctx.rect(plotLeftX, plotTopY, Math.max(0, plotRightX - plotLeftX), Math.max(0, axisTopY - plotTopY + 6));
  ctx.clip();

  let hoveredCluster: PinCluster | null = null;
  if (!compact && pointerX != null && pointerY != null && pointerY >= plotTopY && pointerY <= axisTopY + 6) {
    let bestDist = 11;
    for (const cl of clusters) {
      const d = Math.abs(pointerX - cl.x);
      if (d < bestDist) {
        bestDist = d;
        hoveredCluster = cl;
      }
    }
  }

  const placedLabels: { x0: number; x1: number; y0: number; y1: number }[] = [];
  ctx.font = compact
    ? '600 8.5px "JetBrains Mono", monospace'
    : '600 9.5px "JetBrains Mono", monospace';

  for (const cl of clusters) {
    const isHov = hoveredCluster === cl;
    const col = cl.isUpcoming ? upcomingCol : lineCol;
    const xLine = Math.round(cl.x) + 0.5;

    // Vertical marker line
    ctx.strokeStyle = rgbaHex(col, isHov ? 0.92 : compact ? 0.28 : 0.42);
    ctx.lineWidth = isHov ? 1.5 : 1;
    ctx.setLineDash(isHov ? [] : [3, 4]);
    ctx.beginPath();
    ctx.moveTo(xLine, plotTopY + (compact ? 12 : 22));
    ctx.lineTo(xLine, axisTopY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Diamond pinhead anchored at the X-axis boundary
    ctx.fillStyle = col;
    const r = isHov ? 4 : compact ? 2.5 : 3.2;
    ctx.beginPath();
    ctx.moveTo(xLine, axisTopY - r);
    ctx.lineTo(xLine + r, axisTopY);
    ctx.lineTo(xLine, axisTopY + r);
    ctx.lineTo(xLine - r, axisTopY);
    ctx.closePath();
    ctx.fill();

    // Compact tag near top of plot
    const lead = cl.events[0];
    const shortTitle = shortenEventTitle(lead.title);
    const labelText =
      cl.events.length > 1
        ? `${lead.country} ${shortTitle} +${cl.events.length - 1}`
        : `${lead.country} ${shortTitle}`;
    const tw = ctx.measureText(labelText).width;
    const boxW = Math.ceil(tw + 10);
    const boxH = compact ? 13 : 15;
    const bx = clamp(cl.x - boxW / 2, plotLeftX + 3, Math.max(plotLeftX + 3, plotRightX - boxW - 3));

    let chosenY: number | null = null;
    const baseTop = plotTopY + (compact ? 4 : 6);
    for (let row = 0; row < (compact ? 2 : 3); row++) {
      const yCand = baseTop + row * (boxH + 3);
      if (yCand + boxH > axisTopY - 24) break;
      const hit = placedLabels.some(
        (b) => !(bx + boxW + 3 < b.x0 || bx - 3 > b.x1 || yCand + boxH + 2 < b.y0 || yCand - 2 > b.y1)
      );
      if (!hit) {
        chosenY = yCand;
        placedLabels.push({ x0: bx, x1: bx + boxW, y0: yCand, y1: yCand + boxH });
        break;
      }
    }

    if (chosenY != null) {
      ctx.beginPath();
      ctx.roundRect(bx, chosenY, boxW, boxH, 3);
      ctx.fillStyle = rgbaHex(bgColor, 0.9);
      ctx.fill();
      ctx.strokeStyle = rgbaHex(col, isHov ? 0.95 : 0.65);
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = col;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, bx + boxW / 2, chosenY + boxH / 2 + 0.5);
    }
  }

  // Interactive tooltip panel on canvas when hovering over a pin
  if (hoveredCluster) {
    const shown = hoveredCluster.events.slice(0, 3);
    const lines = shown.map((ev) => {
      const dt = new Date(ev.epoch);
      const hhmm = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const cd = ev.epoch > nowMs ? ` (${formatMacroCountdown(ev.epoch, nowMs)})` : '';
      const stats = [
        ev.actual ? `Act ${ev.actual}` : '',
        ev.forecast ? `Fcst ${ev.forecast}` : '',
        ev.previous ? `Prev ${ev.previous}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      return {
        head: `${ev.country} · ${ev.title}`,
        sub: `${hhmm}${cd}${stats ? ` · ${stats}` : ''}`,
      };
    });

    ctx.font = '600 10px "JetBrains Mono", monospace';
    let maxW = 180;
    for (const ln of lines) {
      maxW = Math.max(maxW, ctx.measureText(ln.head).width + 18, ctx.measureText(ln.sub).width + 18);
    }
    if (hoveredCluster.events.length > 3) {
      lines.push({ head: `+${hoveredCluster.events.length - 3} more high-impact events`, sub: '' });
    }
    const cardW = Math.min(340, Math.ceil(maxW));
    const rowH = 26;
    const cardH = 10 + lines.length * rowH;
    const cardX = clamp(
      hoveredCluster.x + 10 + cardW > plotRightX ? hoveredCluster.x - cardW - 10 : hoveredCluster.x + 10,
      plotLeftX + 6,
      Math.max(plotLeftX + 6, plotRightX - cardW - 6)
    );
    const cardY = clamp(plotTopY + 28, plotTopY + 6, Math.max(plotTopY + 6, axisTopY - cardH - 18));

    ctx.beginPath();
    ctx.roundRect(cardX, cardY, cardW, cardH, 6);
    ctx.fillStyle = rgbaHex(bgColor, 0.96);
    ctx.fill();
    ctx.strokeStyle = rgbaHex(hoveredCluster.isUpcoming ? upcomingCol : lineCol, 0.8);
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    lines.forEach((ln, idx) => {
      const yy = cardY + 6 + idx * rowH;
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.fillStyle = textColor;
      ctx.fillText(ln.head.slice(0, 44), cardX + 8, yy);
      if (ln.sub) {
        ctx.font = '500 9.5px "JetBrains Mono", monospace';
        ctx.fillStyle = mutedColor;
        ctx.fillText(ln.sub.slice(0, 50), cardX + 8, yy + 12);
      }
    });
  }

  ctx.restore();
}
