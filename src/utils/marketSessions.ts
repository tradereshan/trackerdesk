import { Candle } from '../types';
import { clamp } from './format';

export type GlobalSessionId = 'tokyo' | 'london' | 'newYork' | 'sydney' | 'india';

export interface GlobalSessionSpec {
  id: GlobalSessionId;
  name: string;
  shortLabel: string;
  tzLabel: string;
  timeZone: string;
  openHour: number;
  openMinute: number;
  closeHour: number;
  closeMinute: number;
  openText: string;
  closeText: string;
  colorDark: string;
  colorLight: string;
}

export const GLOBAL_SESSIONS: GlobalSessionSpec[] = [
  {
    id: 'tokyo',
    name: 'Tokyo (TSE)',
    shortLabel: 'TYO',
    tzLabel: 'JST',
    timeZone: 'Asia/Tokyo',
    openHour: 9,
    openMinute: 0,
    closeHour: 15,
    closeMinute: 30,
    openText: '09:00',
    closeText: '15:30',
    colorDark: '#38bdf8',
    colorLight: '#0284c7',
  },
  {
    id: 'london',
    name: 'London (LSE)',
    shortLabel: 'LDN',
    tzLabel: 'UK',
    timeZone: 'Europe/London',
    openHour: 8,
    openMinute: 0,
    closeHour: 16,
    closeMinute: 30,
    openText: '08:00',
    closeText: '16:30',
    colorDark: '#818cf8',
    colorLight: '#4f46e5',
  },
  {
    id: 'newYork',
    name: 'New York (NYSE)',
    shortLabel: 'NY',
    tzLabel: 'ET',
    timeZone: 'America/New_York',
    openHour: 9,
    openMinute: 30,
    closeHour: 16,
    closeMinute: 0,
    openText: '09:30',
    closeText: '16:00',
    colorDark: '#34d399',
    colorLight: '#059669',
  },
  {
    id: 'sydney',
    name: 'Sydney (ASX)',
    shortLabel: 'SYD',
    tzLabel: 'AET',
    timeZone: 'Australia/Sydney',
    openHour: 10,
    openMinute: 0,
    closeHour: 16,
    closeMinute: 0,
    openText: '10:00',
    closeText: '16:00',
    colorDark: '#2dd4bf',
    colorLight: '#0d9488',
  },
  {
    id: 'india',
    name: 'Mumbai (NSE)',
    shortLabel: 'NSE',
    tzLabel: 'IST',
    timeZone: 'Asia/Kolkata',
    openHour: 9,
    openMinute: 15,
    closeHour: 15,
    closeMinute: 30,
    openText: '09:15',
    closeText: '15:30',
    colorDark: '#fbbf24',
    colorLight: '#d97706',
  },
];

export const DEFAULT_SESSION_AXIS_MARKETS: Record<GlobalSessionId, boolean> = {
  tokyo: true,
  london: true,
  newYork: true,
  sydney: false,
  india: false,
};

interface LocalClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  isWeekend: boolean;
  dayKey: string;
}

const tzFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getTzFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = tzFormatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
    tzFormatterCache.set(timeZone, fmt);
  }
  return fmt;
}

function getLocalClockParts(utcMs: number, timeZone: string): LocalClockParts {
  const parts = getTzFormatter(timeZone).formatToParts(utcMs);
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let weekday = '';
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'hour') hour = Number(p.value) % 24;
    else if (p.type === 'minute') minute = Number(p.value);
    else if (p.type === 'weekday') weekday = p.value;
  }
  const low = weekday.toLowerCase();
  const isWeekend = low.startsWith('sat') || low.startsWith('sun');
  return {
    year,
    month,
    day,
    hour,
    minute,
    isWeekend,
    dayKey: `${year}-${month}-${day}`,
  };
}

/**
 * Resolves a market-local calendar date + HH:MM in an IANA timeZone to exact UTC epoch ms (DST-safe).
 */
function zonedTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): number {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = targetAsUtc;
  for (let pass = 0; pass < 2; pass++) {
    const p = getLocalClockParts(guess, timeZone);
    const seenAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0, 0);
    const delta = targetAsUtc - seenAsUtc;
    if (delta === 0) break;
    guess += delta;
  }
  return guess;
}

function parseTfMs(tf: string): number {
  const m = /^(\d+)([smhdwkM]+)$/.exec(String(tf || '').trim());
  if (!m) return 60 * 60 * 1000;
  const n = Number(m[1]);
  const u = m[2];
  if (u === 's') return n * 1000;
  if (u === 'm') return n * 60 * 1000;
  if (u === 'h') return n * 60 * 60 * 1000;
  if (u === 'd') return n * 24 * 60 * 60 * 1000;
  if (u === 'w' || u === 'wk') return n * 7 * 24 * 60 * 60 * 1000;
  return 30 * 24 * 60 * 60 * 1000;
}

export function estimateCandleDurationMs(tf: string, candles: Candle[]): number {
  const tfMs = parseTfMs(tf);
  if (candles.length < 3) return tfMs;
  const diffs: number[] = [];
  const start = Math.max(1, candles.length - 40);
  for (let i = start; i < candles.length; i++) {
    const d = candles[i].t - candles[i - 1].t;
    if (d > 0 && d <= 24 * 60 * 60 * 1000) diffs.push(d);
  }
  if (!diffs.length) return tfMs;
  diffs.sort((a, b) => a - b);
  return Math.min(tfMs, diffs[Math.floor(diffs.length / 2)]);
}

export function isIntradayChart(tf: string, candles: Candle[]): boolean {
  const tfMs = parseTfMs(tf);
  if (tfMs >= 24 * 60 * 60 * 1000) return false;
  if (candles.length >= 3) {
    const stepMs = estimateCandleDurationMs(tf, candles);
    if (stepMs >= 16 * 60 * 60 * 1000) return false;
  }
  return true;
}

export function getLiveGlobalSessions(nowMs = Date.now()): {
  spec: GlobalSessionSpec;
  isOpen: boolean;
}[] {
  return GLOBAL_SESSIONS.map((spec) => {
    const p = getLocalClockParts(nowMs, spec.timeZone);
    if (p.isWeekend) return { spec, isOpen: false };
    const minOfDay = p.hour * 60 + p.minute;
    const openMin = spec.openHour * 60 + spec.openMinute;
    const closeMin = spec.closeHour * 60 + spec.closeMinute;
    return { spec, isOpen: minOfDay >= openMin && minOfDay < closeMin };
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

function findBarContainingOrAfter(candles: Candle[], targetMs: number): number {
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].t < targetMs) lo = mid + 1;
    else hi = mid;
  }
  // Check if previous bar covers targetMs
  if (lo > 0 && candles[lo].t > targetMs) {
    return lo - 1;
  }
  return lo;
}

interface SessionSpanToDraw {
  spec: GlobalSessionSpec;
  color: string;
  openMs: number;
  closeMs: number;
  xStart: number;
  xEnd: number;
  openVisible: boolean;
  closeVisible: boolean;
  isOngoing: boolean;
  lane: number;
}

export interface DrawGlobalSessionXAxisParams {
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
  axisBottomY: number;
  xOfLogical: (idx: number) => number;
  theme: 'slate' | 'paper';
  bgColor: string;
  textColor: string;
  mutedColor: string;
  enabledMarkets?: Partial<Record<GlobalSessionId, boolean>>;
  showVerticalLines?: boolean;
  layer?: 'all' | 'lines-only' | 'axis-only';
  compact?: boolean;
  nowMs?: number;
}

/**
 * Draws global market session spans, open/close boundary ticks, and labels
 * directly anchored to the chart's X-axis seam (`axisTopY`), while packing non-overlapping
 * sessions on shared horizontal tracks so candle bodies stay clear and LWC timestamps remain readable.
 */
export function drawGlobalSessionXAxis({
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
  axisBottomY,
  xOfLogical,
  theme,
  bgColor,
  textColor,
  enabledMarkets,
  showVerticalLines = true,
  layer = 'all',
  compact = false,
  nowMs = Date.now(),
}: DrawGlobalSessionXAxisParams): void {
  const n = candles.length;
  if (n < 2 || plotRightX - plotLeftX < 80) return;
  if (!isIntradayChart(tf, candles)) return;

  const activeSpecs = GLOBAL_SESSIONS.filter((s) =>
    enabledMarkets ? enabledMarkets[s.id] ?? DEFAULT_SESSION_AXIS_MARKETS[s.id] : DEFAULT_SESSION_AXIS_MARKETS[s.id]
  );
  if (!activeSpecs.length) return;

  const barMs = Math.max(1000, estimateCandleDurationMs(tf, candles));
  const i0 = clamp(Math.floor(visibleFromIdx), 0, n - 1);
  const i1 = clamp(Math.ceil(visibleToIdx), 0, n - 1);
  const tWinStart = candles[i0].t - 24 * 60 * 60 * 1000;
  const tWinEnd = candles[i1].t + barMs + 24 * 60 * 60 * 1000;
  const firstDataMs = candles[0].t;
  const lastDataEndMs = candles[n - 1].t + barMs;

  // Guard against overly dense multi-week zoom-outs where each session bar is < 8px wide
  const rawSpans: Omit<SessionSpanToDraw, 'lane'>[] = [];
  const DAY_MS = 24 * 60 * 60 * 1000;
  const startUtcDay = Math.floor(tWinStart / DAY_MS) * DAY_MS;

  const mapTimeToX = (tMs: number): number | null => {
    const idx = findBarContainingOrAfter(candles, tMs);
    if (idx < 0 || idx >= n) return null;
    const baseX = xOfLogical(idx);
    if (!Number.isFinite(baseX) || baseX < -5000) return null;
    const barStart = candles[idx].t;
    const nextBarStart = idx + 1 < n ? candles[idx + 1].t : barStart + barMs;
    const spanMs = Math.min(barMs * 1.5, Math.max(1000, nextBarStart - barStart));
    const frac = clamp((tMs - barStart) / spanMs, 0, 1);
    return baseX + (frac - 0.5) * slotPx;
  };

  for (const spec of activeSpecs) {
    const seenDays = new Set<string>();
    const color = theme === 'slate' ? spec.colorDark : spec.colorLight;

    for (let cursor = startUtcDay; cursor <= tWinEnd; cursor += DAY_MS) {
      const p = getLocalClockParts(cursor + 12 * 60 * 60 * 1000, spec.timeZone);
      if (p.isWeekend || seenDays.has(p.dayKey)) continue;
      seenDays.add(p.dayKey);

      const openMs = zonedTimeToUtcMs(p.year, p.month, p.day, spec.openHour, spec.openMinute, spec.timeZone);
      const closeMs = zonedTimeToUtcMs(p.year, p.month, p.day, spec.closeHour, spec.closeMinute, spec.timeZone);
      if (closeMs <= openMs) continue;
      if (closeMs < firstDataMs || openMs > lastDataEndMs) continue;
      if (closeMs < candles[i0].t - barMs || openMs > candles[i1].t + barMs) continue;

      // Skip sessions that have 0 candles overlapping them (e.g., NYSE hours on an NSE-only equity chart)
      const nearIdx = findBarContainingOrAfter(candles, openMs);
      let hasBarInSession = false;
      for (let k = Math.max(0, nearIdx); k < n; k++) {
        const bt = candles[k].t;
        if (bt >= closeMs) break;
        if (bt + barMs > openMs && bt < closeMs) {
          hasBarInSession = true;
          break;
        }
      }
      if (!hasBarInSession) continue;

      const xStartRaw = openMs <= firstDataMs ? xOfLogical(0) - 0.5 * slotPx : mapTimeToX(openMs);
      const isOngoing = nowMs >= openMs && nowMs < closeMs && closeMs > lastDataEndMs;
      const xEndRaw =
        closeMs >= lastDataEndMs ? xOfLogical(n - 1) + 0.5 * slotPx : mapTimeToX(closeMs);

      if (xStartRaw == null || xEndRaw == null) continue;
      const xStart = Math.min(xStartRaw, xEndRaw);
      const xEnd = Math.max(xStartRaw, xEndRaw);
      if (xEnd < plotLeftX || xStart > plotRightX) continue;
      if (xEnd - xStart < 5) continue;

      rawSpans.push({
        spec,
        color,
        openMs,
        closeMs,
        xStart,
        xEnd,
        openVisible: openMs >= firstDataMs && xStart >= plotLeftX - 4 && xStart <= plotRightX + 4,
        closeVisible:
          !isOngoing &&
          closeMs <= lastDataEndMs &&
          xEnd >= plotLeftX - 4 &&
          xEnd <= plotRightX + 4,
        isOngoing,
      });
    }
  }

  if (!rawSpans.length) return;

  // Sort chronologically then pack into minimal non-overlapping horizontal lanes anchored at X-axis
  rawSpans.sort((a, b) => a.xStart - b.xStart || a.spec.openHour - b.spec.openHour);
  const laneRightEdges: number[] = [];
  const packed: SessionSpanToDraw[] = [];
  for (const s of rawSpans) {
    let chosenLane = -1;
    for (let l = 0; l < laneRightEdges.length; l++) {
      if (laneRightEdges[l] <= s.xStart - 2) {
        chosenLane = l;
        break;
      }
    }
    if (chosenLane === -1) {
      if (laneRightEdges.length >= (compact ? 2 : 4)) {
        // Fallback into least recently occupied lane if >4 overlapping intervals
        let minRight = Infinity;
        chosenLane = 0;
        for (let l = 0; l < laneRightEdges.length; l++) {
          if (laneRightEdges[l] < minRight) {
            minRight = laneRightEdges[l];
            chosenLane = l;
          }
        }
      } else {
        chosenLane = laneRightEdges.length;
        laneRightEdges.push(-Infinity);
      }
    }
    laneRightEdges[chosenLane] = Math.max(laneRightEdges[chosenLane], s.xEnd);
    packed.push({ ...s, lane: chosenLane });
  }

  const trackH = compact ? 11 : 14;
  const trackGap = 2;

  ctx.save();

  // 1) Optional subtle vertical Open / Close boundary guides inside main plot
  if (layer !== 'axis-only' && showVerticalLines && !compact) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeftX, plotTopY, Math.max(0, plotRightX - plotLeftX), Math.max(0, axisTopY - plotTopY));
    ctx.clip();

    for (const s of packed) {
      if (s.openVisible) {
        const xO = Math.round(s.xStart) + 0.5;
        ctx.strokeStyle = rgbaHex(s.color, theme === 'slate' ? 0.24 : 0.2);
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(xO, plotTopY);
        ctx.lineTo(xO, axisTopY);
        ctx.stroke();
      }
      if (s.closeVisible) {
        const xC = Math.round(s.xEnd) + 0.5;
        ctx.strokeStyle = rgbaHex(s.color, theme === 'slate' ? 0.16 : 0.14);
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(xC, plotTopY);
        ctx.lineTo(xC, axisTopY);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  if (layer === 'lines-only') {
    ctx.restore();
    return;
  }

  // 2) Session bands & open/close tags anchored directly along the X-axis border (`axisTopY`)
  ctx.beginPath();
  ctx.rect(
    plotLeftX,
    Math.max(plotTopY, axisTopY - (laneRightEdges.length * (trackH + trackGap) + 6)),
    Math.max(0, plotRightX - plotLeftX),
    Math.max(0, axisBottomY - Math.max(plotTopY, axisTopY - (laneRightEdges.length * (trackH + trackGap) + 6)))
  );
  ctx.clip();

  for (const s of packed) {
    const laneBottom = axisTopY - 2 - s.lane * (trackH + trackGap);
    const laneTop = laneBottom - trackH;
    const vx0 = clamp(s.xStart, plotLeftX, plotRightX);
    const vx1 = clamp(s.xEnd, plotLeftX, plotRightX);
    const visW = vx1 - vx0;
    if (visW < 3) continue;

    // Translucent session span bar flush above the X-axis line
    ctx.fillStyle = rgbaHex(s.color, theme === 'slate' ? 0.15 : 0.11);
    ctx.fillRect(vx0, laneTop, visW, trackH);

    // Crisp bottom highlight edge connecting visually to the X-axis
    ctx.fillStyle = rgbaHex(s.color, theme === 'slate' ? 0.85 : 0.8);
    ctx.fillRect(vx0, laneBottom - 2, visW, 2);

    // X-axis seam open/close ticks piercing cleanly onto the X-axis top strip
    if (s.openVisible) {
      const xO = Math.round(s.xStart) + 0.5;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(xO, laneTop);
      ctx.lineTo(xO, Math.min(axisBottomY - 1, axisTopY + 5));
      ctx.stroke();

      // Open diamond notch right on axis border
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.moveTo(xO, axisTopY - 2.5);
      ctx.lineTo(xO + 2.5, axisTopY);
      ctx.lineTo(xO, axisTopY + 2.5);
      ctx.lineTo(xO - 2.5, axisTopY);
      ctx.closePath();
      ctx.fill();
    }

    if (s.closeVisible) {
      const xC = Math.round(s.xEnd) + 0.5;
      ctx.strokeStyle = rgbaHex(s.color, 0.78);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(xC, laneTop + 2);
      ctx.lineTo(xC, Math.min(axisBottomY - 1, axisTopY + 4));
      ctx.stroke();
    }

    // Session label + open/close times inside the visible slice
    if (visW >= 24) {
      ctx.font = compact
        ? '600 9px "JetBrains Mono", monospace'
        : '600 9.5px "JetBrains Mono", monospace';
      const liveTag = s.isOngoing ? ' · OPEN' : '';
      const fullLabel = `${s.spec.shortLabel} ${s.spec.openText}–${s.spec.closeText} ${s.spec.tzLabel}${liveTag}`;
      const midLabel = `${s.spec.shortLabel} ${s.spec.openText}–${s.spec.closeText}${liveTag}`;
      const shortLabel = s.isOngoing ? `${s.spec.shortLabel}·OPEN` : s.spec.shortLabel;

      let chosenText = '';
      if (visW >= ctx.measureText(fullLabel).width + 12) chosenText = fullLabel;
      else if (visW >= ctx.measureText(midLabel).width + 10) chosenText = midLabel;
      else if (visW >= ctx.measureText(shortLabel).width + 8) chosenText = shortLabel;

      if (chosenText) {
        const tw = ctx.measureText(chosenText).width;
        const padX = 5;
        const labelX = clamp(vx0 + 4, plotLeftX + 3, Math.max(plotLeftX + 3, vx1 - tw - padX));
        // Subtle backing under text for guaranteed contrast over candlesticks/grid
        ctx.fillStyle = rgbaHex(bgColor, 0.82);
        ctx.fillRect(labelX - 2, laneTop + 1, tw + 4, trackH - 3);
        ctx.fillStyle = theme === 'slate' ? s.color : textColor;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(chosenText, labelX, laneTop + (trackH - 2) / 2 + 0.5);
      }
    }
  }

  ctx.restore();
}
