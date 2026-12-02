import { Candle } from '../types';
import { fp, fmtT } from './format';

export type ChartDrawingTool =
  | 'none'
  | 'line'
  | 'ray'
  | 'hline'
  | 'vline'
  | 'box'
  | 'arrow'
  | 'channel'
  | 'fib'
  | 'measure'
  | 'long'
  | 'brush'
  | 'text'
  | 'eraser';

export interface ChartDrawingItem {
  id: number;
  type: Exclude<ChartDrawingTool, 'none' | 'eraser'>;
  startLogical: number;
  startPrice: number;
  endLogical: number;
  endPrice: number;
  channelOffsetPrice?: number;
  text?: string;
  brushPoints?: { logical: number; price: number }[];
  color?: string;
}

export const DRAWING_COLORS = [
  { hex: '#3b82f6', name: 'Blue', bgClass: 'bg-blue-500' },
  { hex: '#10b981', name: 'Emerald', bgClass: 'bg-emerald-500' },
  { hex: '#ef4444', name: 'Rose', bgClass: 'bg-rose-500' },
  { hex: '#f59e0b', name: 'Amber', bgClass: 'bg-amber-500' },
  { hex: '#8b5cf6', name: 'Violet', bgClass: 'bg-violet-500' },
  { hex: '#06b6d4', name: 'Cyan', bgClass: 'bg-cyan-500' },
  { hex: '#e2e8f0', name: 'Light', bgClass: 'bg-slate-200' },
] as const;

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

export function formatFibPct(ratio: number): string {
  const pct = ratio * 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestDrawing(
  px: number,
  py: number,
  items: ChartDrawingItem[],
  xAtLogical: (l: number) => number,
  yOf: (p: number) => number,
  xr: number,
  pTop: number,
  pH: number
): ChartDrawingItem | null {
  const tol = 9;
  for (let idx = items.length - 1; idx >= 0; idx--) {
    const item = items[idx];
    const ax0 = xAtLogical(item.startLogical);
    const ax1 = xAtLogical(item.endLogical);
    const ay0 = yOf(item.startPrice);
    const ay1 = yOf(item.endPrice);

    if (item.type === 'hline') {
      if (Math.abs(py - ay0) <= tol) return item;
    } else if (item.type === 'vline') {
      if (Math.abs(px - ax0) <= tol) return item;
    } else if (item.type === 'line' || item.type === 'arrow') {
      if (distToSegment(px, py, ax0, ay0, ax1, ay1) <= tol) return item;
    } else if (item.type === 'ray') {
      const dx = ax1 - ax0;
      const dy = ay1 - ay0;
      if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) {
        if (Math.hypot(px - ax0, py - ay0) <= tol) return item;
      } else {
        const scale = dx > 1 ? Math.max(1, (xr - ax0) / dx) : 200;
        const ex = dx === 0 ? ax0 : ax0 + dx * scale;
        const ey = ay0 + dy * scale;
        if (distToSegment(px, py, ax0, ay0, ex, ey) <= tol) return item;
      }
    } else if (item.type === 'box' || item.type === 'measure' || item.type === 'long') {
      const l = Math.min(ax0, ax1);
      const r = Math.max(ax0, ax1);
      const t = Math.min(ay0, ay1);
      const b = Math.max(ay0, ay1);
      if (px >= l - tol && px <= r + tol && py >= t - tol && py <= b + tol) return item;
      if (item.type === 'long') {
        const entryP = item.startPrice;
        const targetP = item.endPrice;
        const stopP = entryP - (targetP - entryP) * 0.5;
        const yStop = yOf(stopP);
        const t2 = Math.min(ay0, yStop);
        const b2 = Math.max(ay0, yStop);
        if (px >= l - tol && px <= r + tol && py >= t2 - tol && py <= b2 + tol) return item;
      }
    } else if (item.type === 'channel') {
      const offY = yOf(item.startPrice + (item.channelOffsetPrice || 0)) - ay0;
      if (
        distToSegment(px, py, ax0, ay0, ax1, ay1) <= tol ||
        distToSegment(px, py, ax0, ay0 + offY, ax1, ay1 + offY) <= tol
      ) {
        return item;
      }
    } else if (item.type === 'brush' && item.brushPoints && item.brushPoints.length > 1) {
      for (let i = 1; i < item.brushPoints.length; i++) {
        const pA = item.brushPoints[i - 1];
        const pB = item.brushPoints[i];
        if (
          distToSegment(px, py, xAtLogical(pA.logical), yOf(pA.price), xAtLogical(pB.logical), yOf(pB.price)) <= tol
        ) {
          return item;
        }
      }
    } else if (item.type === 'text') {
      if (px >= ax0 - 8 && px <= ax0 + 160 && py >= ay0 - 16 && py <= ay0 + 16) return item;
    } else if (item.type === 'fib') {
      const visL = Math.max(0, Math.min(ax0, ax1));
      const visR = Math.min(xr, Math.max(ax0, ax1) < Math.min(ax0, ax1) + 48 ? Math.min(ax0, ax1) + 120 : Math.max(ax0, ax1));
      if (px >= visL - tol && px <= visR + tol) {
        for (const ratio of FIB_LEVELS) {
          const lvlPrice = item.endPrice + (item.startPrice - item.endPrice) * ratio;
          const y = yOf(lvlPrice);
          if (y >= pTop && y <= pTop + pH && Math.abs(py - y) <= tol) return item;
        }
      }
    }
  }
  return null;
}

export function renderChartDrawings(params: {
  g: CanvasRenderingContext2D;
  drawings: ChartDrawingItem[];
  draft: ChartDrawingItem | null;
  hoveredId: number | null;
  isEraser: boolean;
  W: number;
  padR: number;
  pTop: number;
  pH: number;
  slot: number;
  lrFrom: number;
  candles: Candle[];
  ts: { logicalToCoordinate: (l: any) => number | null };
  yOf: (p: number) => number;
  colors: { bg: string; mute: string; tx: string; up: string; down: string; acc: string; acc2: string; bb: string; e1: string };
}) {
  const {
    g,
    drawings,
    draft,
    hoveredId,
    isEraser,
    W,
    padR,
    pTop,
    pH,
    slot,
    lrFrom,
    candles,
    ts,
    yOf,
    colors: C,
  } = params;

  const allDrawings = draft ? [...drawings, draft] : drawings;
  if (!allDrawings.length) return;

  const xr = W - padR;
  const xAtLogical = (logical: number) => {
    const coord = ts.logicalToCoordinate(logical as any);
    return coord != null ? coord : (logical - lrFrom) * slot;
  };

  const fibColor = (ratio: number) => {
    if (ratio === 0.618) return C.acc2;
    if (ratio === 0.5) return C.acc;
    if (ratio === 0.382) return C.e1;
    if (ratio === 0 || ratio === 1) return C.mute;
    return C.bb;
  };

  g.save();
  g.beginPath();
  g.rect(0, pTop, xr, pH);
  g.clip();

  for (const item of allDrawings) {
    const isDraft = draft?.id === item.id;
    const isHovered = hoveredId === item.id;
    const ax0 = xAtLogical(item.startLogical);
    const ax1 = xAtLogical(item.endLogical);
    const ay0 = yOf(item.startPrice);
    const ay1 = yOf(item.endPrice);
    const col = isHovered && isEraser ? '#f43f5e' : item.color || '#3b82f6';

    g.save();

    if (item.type === 'line' || item.type === 'arrow') {
      g.globalAlpha = isHovered ? 1 : 0.92;
      g.strokeStyle = col;
      g.lineWidth = isHovered ? 2.5 : 2;
      g.beginPath();
      g.moveTo(ax0, ay0);
      g.lineTo(ax1, ay1);
      g.stroke();

      if (item.type === 'arrow') {
        const angle = Math.atan2(ay1 - ay0, ax1 - ax0);
        const headLen = 11;
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(ax1, ay1);
        g.lineTo(ax1 - headLen * Math.cos(angle - Math.PI / 6), ay1 - headLen * Math.sin(angle - Math.PI / 6));
        g.lineTo(ax1 - headLen * Math.cos(angle + Math.PI / 6), ay1 - headLen * Math.sin(angle + Math.PI / 6));
        g.closePath();
        g.fill();
      }

      // Endpoint anchors
      g.fillStyle = C.bg;
      g.strokeStyle = col;
      g.lineWidth = 1.5;
      for (const [px, py] of [
        [ax0, ay0],
        [ax1, ay1],
      ] as const) {
        g.beginPath();
        g.arc(px, py, isDraft || isHovered ? 4 : 3, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
    } else if (item.type === 'ray') {
      const dx = ax1 - ax0;
      const dy = ay1 - ay0;
      let ex = ax1;
      let ey = ay1;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        const tMax = dx > 0.5 ? Math.max(1, (xr - ax0) / dx) : dx < -0.5 ? Math.max(1, (0 - ax0) / dx) : 200;
        ex = ax0 + dx * Math.min(tMax, 500);
        ey = ay0 + dy * Math.min(tMax, 500);
      }
      g.globalAlpha = isHovered ? 1 : 0.92;
      g.strokeStyle = col;
      g.lineWidth = isHovered ? 2.5 : 1.75;
      g.beginPath();
      g.moveTo(ax0, ay0);
      g.lineTo(ex, ey);
      g.stroke();

      g.fillStyle = C.bg;
      g.strokeStyle = col;
      g.lineWidth = 1.5;
      for (const [px, py] of [
        [ax0, ay0],
        [ax1, ay1],
      ] as const) {
        g.beginPath();
        g.arc(px, py, 3.5, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
    } else if (item.type === 'hline') {
      const y = Math.round(ay0) + 0.5;
      if (y >= pTop && y <= pTop + pH) {
        g.globalAlpha = isHovered ? 1 : 0.9;
        g.strokeStyle = col;
        g.lineWidth = isHovered ? 2.25 : 1.5;
        g.setLineDash([6, 4]);
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(xr, y);
        g.stroke();
        g.setLineDash([]);

        const label = fp(item.startPrice);
        g.font = '600 10px "JetBrains Mono", monospace';
        const tw = g.measureText(label).width + 12;
        const bx = Math.max(6, xr - tw - 8);
        g.fillStyle = col;
        g.globalAlpha = 0.95;
        g.beginPath();
        g.roundRect(bx, y - 9, tw, 18, 3);
        g.fill();
        g.fillStyle = '#ffffff';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(label, bx + tw / 2, y + 0.5);
      }
    } else if (item.type === 'vline') {
      const x = Math.round(ax0) + 0.5;
      if (x >= 0 && x <= xr) {
        g.globalAlpha = isHovered ? 1 : 0.85;
        g.strokeStyle = col;
        g.lineWidth = isHovered ? 2.25 : 1.5;
        g.setLineDash([5, 4]);
        g.beginPath();
        g.moveTo(x, pTop);
        g.lineTo(x, pTop + pH);
        g.stroke();
        g.setLineDash([]);

        const idx = Math.max(0, Math.min(candles.length - 1, Math.round(item.startLogical)));
        const stamp = candles[idx] ? fmtT(candles[idx].t) : `#${idx}`;
        g.font = '600 10px "JetBrains Mono", monospace';
        const tw = g.measureText(stamp).width + 10;
        const bx = Math.max(4, Math.min(xr - tw - 4, x - tw / 2));
        g.fillStyle = col;
        g.globalAlpha = 0.92;
        g.beginPath();
        g.roundRect(bx, pTop + pH - 22, tw, 18, 3);
        g.fill();
        g.fillStyle = '#ffffff';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(stamp, bx + tw / 2, pTop + pH - 13);
      }
    } else if (item.type === 'box') {
      const leftX = Math.min(ax0, ax1);
      const topY = Math.min(ay0, ay1);
      const boxW = Math.abs(ax1 - ax0);
      const boxH = Math.abs(ay1 - ay0);
      g.fillStyle = col;
      g.globalAlpha = isHovered ? 0.22 : 0.13;
      g.fillRect(leftX, topY, boxW, boxH);
      g.globalAlpha = isHovered ? 1 : 0.88;
      g.strokeStyle = col;
      g.lineWidth = isHovered ? 2 : 1.5;
      g.strokeRect(leftX, topY, boxW, boxH);

      if (isDraft || isHovered) {
        const hiP = Math.max(item.startPrice, item.endPrice);
        const loP = Math.min(item.startPrice, item.endPrice);
        g.font = '600 10px "JetBrains Mono", monospace';
        g.fillStyle = col;
        g.textAlign = 'left';
        g.textBaseline = 'bottom';
        g.fillText(`${fp(hiP)} – ${fp(loP)}`, leftX + 4, Math.max(pTop + 14, topY - 3));
      }
    } else if (item.type === 'channel') {
      const offY = yOf(item.startPrice + (item.channelOffsetPrice || 0)) - ay0;
      g.fillStyle = col;
      g.globalAlpha = isHovered ? 0.18 : 0.11;
      g.beginPath();
      g.moveTo(ax0, ay0);
      g.lineTo(ax1, ay1);
      g.lineTo(ax1, ay1 + offY);
      g.lineTo(ax0, ay0 + offY);
      g.closePath();
      g.fill();

      g.globalAlpha = 0.92;
      g.strokeStyle = col;
      g.lineWidth = isHovered ? 2 : 1.5;
      g.beginPath();
      g.moveTo(ax0, ay0);
      g.lineTo(ax1, ay1);
      g.moveTo(ax0, ay0 + offY);
      g.lineTo(ax1, ay1 + offY);
      g.stroke();

      g.setLineDash([4, 3]);
      g.globalAlpha = 0.6;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(ax0, ay0 + offY / 2);
      g.lineTo(ax1, ay1 + offY / 2);
      g.stroke();
      g.setLineDash([]);
    } else if (item.type === 'measure') {
      const leftX = Math.min(ax0, ax1);
      const topY = Math.min(ay0, ay1);
      const boxW = Math.abs(ax1 - ax0);
      const boxH = Math.abs(ay1 - ay0);
      const isGain = item.endPrice >= item.startPrice;
      const mCol = isHovered && isEraser ? '#f43f5e' : isGain ? '#10b981' : '#ef4444';

      g.fillStyle = mCol;
      g.globalAlpha = 0.15;
      g.fillRect(leftX, topY, boxW, boxH);
      g.globalAlpha = 0.85;
      g.strokeStyle = mCol;
      g.lineWidth = 1.25;
      g.setLineDash([4, 3]);
      g.strokeRect(leftX, topY, boxW, boxH);
      g.setLineDash([]);

      // Directional crosshair arrows inside box
      const midX = leftX + boxW / 2;
      const midY = topY + boxH / 2;
      g.beginPath();
      g.moveTo(leftX, midY);
      g.lineTo(leftX + boxW, midY);
      g.moveTo(midX, topY);
      g.lineTo(midX, topY + boxH);
      g.stroke();

      const diff = item.endPrice - item.startPrice;
      const pct = item.startPrice !== 0 ? (diff / item.startPrice) * 100 : 0;
      const bars = Math.max(0, Math.round(Math.abs(item.endLogical - item.startLogical)));
      const label = `${diff >= 0 ? '+' : ''}${fp(diff)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${bars} bars`;
      g.font = '600 10px "JetBrains Mono", monospace';
      const tw = g.measureText(label).width + 14;
      const bx = Math.max(6, Math.min(xr - tw - 6, midX - tw / 2));
      const by = isGain ? Math.max(pTop + 4, topY - 24) : Math.min(pTop + pH - 22, topY + boxH + 4);
      g.fillStyle = mCol;
      g.globalAlpha = 0.95;
      g.beginPath();
      g.roundRect(bx, by, tw, 18, 4);
      g.fill();
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label, bx + tw / 2, by + 9);
    } else if (item.type === 'long') {
      const leftX = Math.min(ax0, ax1);
      const boxW = Math.max(48, Math.abs(ax1 - ax0));
      const entryP = item.startPrice;
      const targetP = item.endPrice;
      const stopP = entryP - (targetP - entryP) * 0.5;
      const yEntry = yOf(entryP);
      const yTarget = yOf(targetP);
      const yStop = yOf(stopP);

      // Profit zone
      g.fillStyle = '#10b981';
      g.globalAlpha = 0.16;
      g.fillRect(leftX, Math.min(yEntry, yTarget), boxW, Math.abs(yTarget - yEntry));
      g.globalAlpha = 0.9;
      g.strokeStyle = '#10b981';
      g.lineWidth = 1.25;
      g.strokeRect(leftX, Math.min(yEntry, yTarget), boxW, Math.abs(yTarget - yEntry));

      // Risk zone
      g.fillStyle = '#ef4444';
      g.globalAlpha = 0.16;
      g.fillRect(leftX, Math.min(yEntry, yStop), boxW, Math.abs(yStop - yEntry));
      g.globalAlpha = 0.9;
      g.strokeStyle = '#ef4444';
      g.strokeRect(leftX, Math.min(yEntry, yStop), boxW, Math.abs(yStop - yEntry));

      // Entry center line
      g.strokeStyle = C.tx;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(leftX, yEntry);
      g.lineTo(leftX + boxW, yEntry);
      g.stroke();

      g.font = '600 10px "JetBrains Mono", monospace';
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      if (boxW >= 80) {
        g.fillStyle = '#10b981';
        g.fillText(`TP ${fp(targetP)}`, leftX + 6, yTarget + (targetP >= entryP ? 10 : -10));
        g.fillStyle = '#ef4444';
        g.fillText(`SL ${fp(stopP)}`, leftX + 6, yStop + (targetP >= entryP ? -10 : 10));
        g.fillStyle = C.tx;
        g.fillText(`Entry ${fp(entryP)} · 2.0R`, leftX + 6, yEntry - 9);
      }
    } else if (item.type === 'brush' && item.brushPoints && item.brushPoints.length > 1) {
      g.globalAlpha = isHovered ? 1 : 0.9;
      g.strokeStyle = col;
      g.lineWidth = isHovered ? 3.5 : 2.5;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      item.brushPoints.forEach((pt, idx) => {
        const px = xAtLogical(pt.logical);
        const py = yOf(pt.price);
        if (idx === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      });
      g.stroke();
    } else if (item.type === 'text' && item.text) {
      const px = ax0;
      const py = ay0;
      g.font = '600 11px "Plus Jakarta Sans", sans-serif';
      const tw = g.measureText(item.text).width + 16;
      const th = 24;
      g.fillStyle = '#0f172a';
      g.globalAlpha = 0.9;
      g.beginPath();
      g.roundRect(px, py - th / 2, tw, th, 6);
      g.fill();
      g.strokeStyle = col;
      g.lineWidth = isHovered ? 2 : 1.25;
      g.stroke();
      g.fillStyle = '#f8fafc';
      g.globalAlpha = 1;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(item.text, px + 8, py + 0.5);
    } else if (item.type === 'fib') {
      let leftX = Math.min(ax0, ax1);
      let rightX = Math.max(ax0, ax1);
      if (rightX - leftX < 48) rightX = leftX + 120;
      const visL = Math.max(0, leftX);
      const visR = Math.min(xr, rightX);
      if (visR > visL) {
        for (let k = 0; k < FIB_LEVELS.length - 1; k++) {
          const rA = FIB_LEVELS[k];
          const rB = FIB_LEVELS[k + 1];
          const pA = item.endPrice + (item.startPrice - item.endPrice) * rA;
          const pB = item.endPrice + (item.startPrice - item.endPrice) * rB;
          const yA = yOf(pA);
          const yB = yOf(pB);
          const bandTop = Math.min(yA, yB);
          const bandH = Math.abs(yB - yA);
          if (bandH <= 0 || bandTop > pTop + pH || bandTop + bandH < pTop) continue;
          g.fillStyle = fibColor(rB);
          g.globalAlpha = rB === 0.618 || rA === 0.5 ? 0.09 : 0.05;
          g.fillRect(visL, bandTop, visR - visL, bandH);
        }
        g.globalAlpha = 0.75;
        g.strokeStyle = C.mute;
        g.lineWidth = 1;
        g.setLineDash([4, 3]);
        g.beginPath();
        g.moveTo(ax0, ay0);
        g.lineTo(ax1, ay1);
        g.stroke();
        g.setLineDash([]);
        g.font = '10px "JetBrains Mono", monospace';
        g.textBaseline = 'bottom';
        for (const ratio of FIB_LEVELS) {
          const lvlPrice = item.endPrice + (item.startPrice - item.endPrice) * ratio;
          const y = Math.round(yOf(lvlPrice)) + 0.5;
          if (y < pTop || y > pTop + pH) continue;
          const rCol = isHovered && isEraser ? '#f43f5e' : fibColor(ratio);
          g.globalAlpha = ratio === 0.618 || ratio === 0.5 ? 0.95 : 0.78;
          g.strokeStyle = rCol;
          g.lineWidth = ratio === 0.618 || ratio === 0.5 ? 1.5 : 1;
          g.beginPath();
          g.moveTo(visL, y);
          g.lineTo(visR, y);
          g.stroke();
          g.globalAlpha = 1;
          g.fillStyle = rCol;
          const label = `${formatFibPct(ratio)} · ${fp(lvlPrice)}`;
          const tw = g.measureText(label).width;
          if (visR - visL >= tw + 8) {
            g.textAlign = 'left';
            g.fillText(label, visL + 6, y - 2);
          }
        }
      }
    }

    g.restore();
  }

  g.restore();
}
