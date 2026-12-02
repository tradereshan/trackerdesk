import React, { useMemo, useState } from 'react';
import { Layers, Plus, Trash2 } from 'lucide-react';
import { OptionLegInput, evaluateOptionStrategy } from '../utils/optionPayoff';
import { usdCompact } from '../utils/format';

export interface OptionChainStrikePair {
  strike: number;
  call?: {
    bid_price?: number;
    ask_price?: number;
    mark_price?: number;
    mark_iv?: number;
    delta?: number;
  };
  put?: {
    bid_price?: number;
    ask_price?: number;
    mark_price?: number;
    mark_iv?: number;
    delta?: number;
  };
}

interface OptionStrategyBuilderProps {
  symbol: string;
  spot: number;
  expiryMs: number;
  quoteType: 'linear' | 'inverse';
  rows: OptionChainStrikePair[];
  legs: OptionLegInput[];
  onChangeLegs: React.Dispatch<React.SetStateAction<OptionLegInput[]>>;
}

function fmtUsdSigned(v: number): string {
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const OptionStrategyBuilder: React.FC<OptionStrategyBuilderProps> = ({
  symbol,
  spot,
  expiryMs,
  quoteType,
  rows,
  legs,
  onChangeLegs,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const summary = useMemo(
    () => (spot > 0 ? evaluateOptionStrategy(legs, spot) : null),
    [legs, spot]
  );

  const contractPriceUsd = (
    opt: { bid_price?: number; ask_price?: number; mark_price?: number } | undefined,
    side: 'BUY' | 'SELL'
  ): number => {
    if (!opt || spot <= 0) return 0;
    const raw =
      side === 'BUY'
        ? opt.ask_price || opt.mark_price || opt.bid_price || 0
        : opt.bid_price || opt.mark_price || opt.ask_price || 0;
    return quoteType === 'inverse' ? raw * spot : raw;
  };

  const applyPreset = (
    preset: 'straddle' | 'strangle' | 'bullCall' | 'bearPut' | 'ironCondor'
  ) => {
    if (!rows.length || spot <= 0) return;
    let atmIdx = 0;
    let bestDiff = Infinity;
    rows.forEach((r, idx) => {
      const d = Math.abs(r.strike - spot);
      if (d < bestDiff) {
        bestDiff = d;
        atmIdx = idx;
      }
    });

    const clampIdx = (i: number) => Math.max(0, Math.min(rows.length - 1, i));
    const mkLeg = (
      idx: number,
      type: 'call' | 'put',
      side: 'BUY' | 'SELL',
      tag: string
    ): OptionLegInput | null => {
      const r = rows[clampIdx(idx)];
      if (!r) return null;
      const opt = type === 'call' ? r.call : r.put;
      const prem = contractPriceUsd(opt, side);
      return {
        id: `${preset}-${tag}-${r.strike}-${type}-${side}-${Math.random().toString(36).slice(2, 6)}`,
        side,
        type,
        strike: r.strike,
        qty: 1,
        premiumUsd: prem > 0 ? prem : spot * 0.025,
        ivPct: opt?.mark_iv || 55,
        expiryMs,
        delta: opt?.delta,
      };
    };

    const next: OptionLegInput[] = [];
    if (preset === 'straddle') {
      const c = mkLeg(atmIdx, 'call', 'BUY', '1');
      const p = mkLeg(atmIdx, 'put', 'BUY', '2');
      if (c) next.push(c);
      if (p) next.push(p);
    } else if (preset === 'strangle') {
      const c = mkLeg(atmIdx + 2, 'call', 'BUY', '1');
      const p = mkLeg(atmIdx - 2, 'put', 'BUY', '2');
      if (c) next.push(c);
      if (p) next.push(p);
    } else if (preset === 'bullCall') {
      const b = mkLeg(atmIdx, 'call', 'BUY', '1');
      const s = mkLeg(atmIdx + 2, 'call', 'SELL', '2');
      if (b) next.push(b);
      if (s) next.push(s);
    } else if (preset === 'bearPut') {
      const b = mkLeg(atmIdx, 'put', 'BUY', '1');
      const s = mkLeg(atmIdx - 2, 'put', 'SELL', '2');
      if (b) next.push(b);
      if (s) next.push(s);
    } else if (preset === 'ironCondor') {
      const pBuy = mkLeg(atmIdx - 3, 'put', 'BUY', '1');
      const pSell = mkLeg(atmIdx - 1, 'put', 'SELL', '2');
      const cSell = mkLeg(atmIdx + 1, 'call', 'SELL', '3');
      const cBuy = mkLeg(atmIdx + 3, 'call', 'BUY', '4');
      [pBuy, pSell, cSell, cBuy].forEach((x) => {
        if (x) next.push(x);
      });
    }
    if (next.length) onChangeLegs(next);
  };

  const chartSvg = useMemo(() => {
    if (!summary || summary.points.length < 2) return null;
    const W = 680;
    const H = 220;
    const padL = 56;
    const padR = 16;
    const padT = 18;
    const padB = 28;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;

    const pts = summary.points;
    const minP = pts[0].price;
    const maxP = pts[pts.length - 1].price;
    const spanP = Math.max(1e-9, maxP - minP);

    const absBound = Math.max(
      1,
      Math.abs(summary.minGridPnl),
      Math.abs(summary.maxGridPnl)
    ) * 1.1;

    const xOf = (p: number) => padL + ((p - minP) / spanP) * innerW;
    const yOf = (pnl: number) => padT + innerH / 2 - (pnl / absBound) * (innerH / 2);
    const yZero = yOf(0);

    const expPath = pts
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xOf(pt.price).toFixed(1)} ${yOf(pt.expiryPnl).toFixed(1)}`)
      .join(' ');
    const theoPath = pts
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xOf(pt.price).toFixed(1)} ${yOf(pt.theoreticalPnl).toFixed(1)}`)
      .join(' ');

    const posPoly =
      `M ${xOf(pts[0].price).toFixed(1)} ${yZero.toFixed(1)} ` +
      pts
        .map((pt) => `L ${xOf(pt.price).toFixed(1)} ${yOf(Math.max(0, pt.expiryPnl)).toFixed(1)}`)
        .join(' ') +
      ` L ${xOf(pts[pts.length - 1].price).toFixed(1)} ${yZero.toFixed(1)} Z`;

    const negPoly =
      `M ${xOf(pts[0].price).toFixed(1)} ${yZero.toFixed(1)} ` +
      pts
        .map((pt) => `L ${xOf(pt.price).toFixed(1)} ${yOf(Math.min(0, pt.expiryPnl)).toFixed(1)}`)
        .join(' ') +
      ` L ${xOf(pts[pts.length - 1].price).toFixed(1)} ${yZero.toFixed(1)} Z`;

    return { W, H, padL, padR, padT, padB, innerW, innerH, xOf, yOf, yZero, expPath, theoPath, posPoly, negPoly };
  }, [summary]);

  return (
    <section className="td-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-blue-500 shrink-0" />
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Options Strategy Payoff &amp; Greeks Builder
            </h2>
            <p className="text-[11px] font-mono text-slate-400">
              Click Bid (Sell) or Ask (Buy) in the chain below or load a multi-leg preset
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['straddle', 'Long Straddle'],
              ['strangle', 'Strangle'],
              ['bullCall', 'Bull Call Spread'],
              ['bearPut', 'Bear Put Spread'],
              ['ironCondor', 'Iron Condor'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => applyPreset(id)}
              disabled={!rows.length || !spot}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3 h-3 text-blue-500" />
              <span>{label}</span>
            </button>
          ))}
          {legs.length > 0 && (
            <button
              type="button"
              onClick={() => onChangeLegs([])}
              className="px-2 py-1 rounded-md text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer whitespace-nowrap shrink-0"
            >
              Clear Legs
            </button>
          )}
        </div>
      </div>

      {!legs.length ? (
        <div className="py-5 px-4 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
          Select a preset above or click any <strong>Bid</strong> / <strong>Ask</strong> price inside the {symbol} strike table to plot expiry &amp; T+0 payoff curves with live Greeks.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Left: Selected Legs + Net Metrics */}
          <div className="xl:col-span-5 space-y-3">
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg max-h-56 overflow-y-auto text-xs font-mono tabular-nums">
              {legs.map((leg) => (
                <div key={leg.id} className="px-2.5 py-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeLegs((prev) =>
                          prev.map((x) =>
                            x.id === leg.id
                              ? { ...x, side: x.side === 'BUY' ? 'SELL' : 'BUY' }
                              : x
                          )
                        )
                      }
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                        leg.side === 'BUY'
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {leg.side}
                    </button>
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      {leg.strike.toLocaleString()} {leg.type === 'call' ? 'CE' : 'PE'}
                    </span>
                    <span className="text-slate-400 text-[11px]">
                      ${leg.premiumUsd.toFixed(1)} · IV {leg.ivPct.toFixed(0)}%
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="number"
                      min="1"
                      max="1000"
                      step="1"
                      value={leg.qty}
                      onChange={(e) => {
                        const q = Math.max(1, Number(e.target.value) || 1);
                        onChangeLegs((prev) =>
                          prev.map((x) => (x.id === leg.id ? { ...x, qty: q } : x))
                        );
                      }}
                      aria-label="Leg quantity"
                      className="w-12 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-right text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onChangeLegs((prev) => prev.filter((x) => x.id !== leg.id))
                      }
                      aria-label="Remove leg"
                      className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {summary && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400">Net Premium</div>
                  <div
                    className={`font-bold ${
                      summary.netDebitCredit >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {summary.netDebitCredit >= 0 ? 'Credit ' : 'Debit '}
                    ${Math.abs(summary.netDebitCredit).toFixed(2)}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400">Max Profit</div>
                  <div className="font-bold text-emerald-600 dark:text-emerald-400">
                    {summary.maxProfit === 'Unlimited'
                      ? 'Unlimited'
                      : fmtUsdSigned(summary.maxProfit)}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-400">Max Loss</div>
                  <div className="font-bold text-rose-600 dark:text-rose-400">
                    {summary.maxLoss === 'Unlimited'
                      ? 'Unlimited'
                      : fmtUsdSigned(summary.maxLoss)}
                  </div>
                </div>
                <div className="col-span-2 sm:col-span-3 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-500">
                    Breakeven:{' '}
                    <strong className="text-slate-900 dark:text-slate-100">
                      {summary.breakevens.length
                        ? summary.breakevens.map((b) => Math.round(b).toLocaleString()).join(' / ')
                        : '—'}
                    </strong>
                  </span>
                  <span className="text-slate-500">
                    Δ {summary.netGreeks.delta.toFixed(3)} · Θ{' '}
                    {summary.netGreeks.thetaPerDay.toFixed(1)}/d · ν{' '}
                    {summary.netGreeks.vega.toFixed(1)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Right: Interactive Payoff Diagram */}
          <div className="xl:col-span-7 space-y-2">
            {summary && chartSvg && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500">
                  <span>
                    {hoverIdx != null && summary.points[hoverIdx]
                      ? `Expiry @ ${Math.round(summary.points[hoverIdx].price).toLocaleString()}: ${fmtUsdSigned(
                          summary.points[hoverIdx].expiryPnl
                        )} · T+0: ${fmtUsdSigned(summary.points[hoverIdx].theoreticalPnl)}`
                      : `Spot $${spot.toLocaleString()} · Expiry solid vs. T+0 theoretical dashed`}
                  </span>
                  <div className="flex items-center gap-3 text-[10px]">
                    <span className="text-emerald-600 dark:text-emerald-400">— Expiry P&amp;L</span>
                    <span className="text-blue-500">-- T+0 Curve</span>
                  </div>
                </div>

                <svg
                  viewBox={`0 0 ${chartSvg.W} ${chartSvg.H}`}
                  className="w-full h-56 select-none"
                  onMouseLeave={() => setHoverIdx(null)}
                >
                  {/* Zero P&L Line */}
                  <line
                    x1={chartSvg.padL}
                    y1={chartSvg.yZero}
                    x2={chartSvg.W - chartSvg.padR}
                    y2={chartSvg.yZero}
                    stroke="currentColor"
                    className="text-slate-300 dark:text-slate-700"
                    strokeWidth={1}
                  />
                  <text
                    x={chartSvg.padL - 6}
                    y={chartSvg.yZero + 3}
                    textAnchor="end"
                    className="fill-slate-400 text-[9px] font-mono"
                  >
                    $0
                  </text>
                  <text
                    x={chartSvg.padL - 6}
                    y={chartSvg.padT + 4}
                    textAnchor="end"
                    className="fill-emerald-500 text-[9px] font-mono"
                  >
                    +{usdCompact(summary.maxGridPnl)}
                  </text>
                  <text
                    x={chartSvg.padL - 6}
                    y={chartSvg.H - chartSvg.padB}
                    textAnchor="end"
                    className="fill-rose-500 text-[9px] font-mono"
                  >
                    -{usdCompact(Math.abs(summary.minGridPnl))}
                  </text>

                  {/* Profit & Loss Shading */}
                  <path d={chartSvg.posPoly} fill="rgba(16,185,129,0.16)" />
                  <path d={chartSvg.negPoly} fill="rgba(239,68,68,0.16)" />

                  {/* Spot Price Vertical */}
                  <line
                    x1={chartSvg.xOf(spot)}
                    y1={chartSvg.padT}
                    x2={chartSvg.xOf(spot)}
                    y2={chartSvg.H - chartSvg.padB}
                    stroke="#3b82f6"
                    strokeWidth={1.2}
                    strokeDasharray="3 3"
                  />

                  {/* Curves */}
                  <path
                    d={chartSvg.theoPath}
                    fill="none"
                    stroke="#3b82f6"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                  />
                  <path
                    d={chartSvg.expPath}
                    fill="none"
                    stroke="#10b981"
                    strokeWidth={2}
                  />

                  {/* Breakeven Dots */}
                  {summary.breakevens.map((be, idx) => (
                    <circle
                      key={idx}
                      cx={chartSvg.xOf(be)}
                      cy={chartSvg.yZero}
                      r={3.5}
                      fill="#f59e0b"
                    />
                  ))}

                  {/* Hover Targets */}
                  {summary.points.map((pt, idx) => {
                    const slotW = chartSvg.innerW / summary.points.length;
                    return (
                      <rect
                        key={idx}
                        x={chartSvg.padL + idx * slotW}
                        y={chartSvg.padT}
                        width={Math.max(2, slotW)}
                        height={chartSvg.innerH}
                        fill="transparent"
                        className="cursor-crosshair"
                        onMouseEnter={() => setHoverIdx(idx)}
                      />
                    );
                  })}

                  {hoverIdx != null && summary.points[hoverIdx] && (
                    <g pointerEvents="none">
                      <line
                        x1={chartSvg.xOf(summary.points[hoverIdx].price)}
                        y1={chartSvg.padT}
                        x2={chartSvg.xOf(summary.points[hoverIdx].price)}
                        y2={chartSvg.H - chartSvg.padB}
                        stroke="#94a3b8"
                        strokeWidth={1}
                        strokeDasharray="2 2"
                      />
                      <circle
                        cx={chartSvg.xOf(summary.points[hoverIdx].price)}
                        cy={chartSvg.yOf(summary.points[hoverIdx].expiryPnl)}
                        r={4}
                        fill="#10b981"
                      />
                    </g>
                  )}

                  {/* X-axis labels */}
                  {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                    const p =
                      summary.points[0].price +
                      f * (summary.points[summary.points.length - 1].price - summary.points[0].price);
                    return (
                      <text
                        key={f}
                        x={chartSvg.xOf(p)}
                        y={chartSvg.H - 8}
                        textAnchor="middle"
                        className="fill-slate-400 text-[9px] font-mono"
                      >
                        {Math.round(p).toLocaleString()}
                      </text>
                    );
                  })}
                </svg>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
