import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, Layers, Plus, Trash2 } from 'lucide-react';
import { PortfolioHoldingItem, SimTradeItem, SymbolSource } from '../types';
import { LiveQuoteResult } from '../services/liveQuote';
import { computeCrossLiqPrice, computeIsolatedLiqPrice } from '../utils/simAnalytics';

interface DcaTargetSummary {
  id: string;
  label: string;
  symbol: string;
  source: SymbolSource;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  qty: number;
  leverage: number;
  marginMode: 'ISOLATED' | 'CROSS';
  marginUsedUsd: number;
  currency: 'USD' | 'INR';
  liveMark: number;
  trade?: SimTradeItem;
  holding?: PortfolioHoldingItem;
}

interface TrancheInput {
  id: string;
  price: string;
  qty: string;
}

interface SimDcaPlannerPanelProps {
  openEnriched: { trade: SimTradeItem; mark: number }[];
  holdingsEnriched: { holding: PortfolioHoldingItem; mark: number; costUsd: number }[];
  defaultSym: string;
  defaultSrc: SymbolSource;
  defaultLivePrice: number;
  defaultCur: 'USD' | 'INR';
  usdInr: number;
  simCashUsd: number;
  feeRatePct: number;
  quotes: Map<string, LiveQuoteResult>;
  onExecuteScaleIn: (
    trade: SimTradeItem,
    addQty: number,
    fillPrice: number,
    addMarginUsd: number,
    addFeeUsd: number
  ) => Promise<void>;
  onPlaceLimitTranche: (params: {
    symbol: string;
    source: SymbolSource;
    side: 'LONG' | 'SHORT';
    triggerPrice: number;
    qty: number;
    leverage: number;
    marginMode: 'ISOLATED' | 'CROSS';
    currency: 'USD' | 'INR';
  }) => Promise<void>;
  onToast?: (msg: string) => void;
}

function fmtUsd(v: number): string {
  const sign = v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtPrice(v: number, cur: 'USD' | 'INR'): string {
  const abs = Math.abs(v);
  const dec = abs >= 1000 ? 2 : abs >= 10 ? 2 : 4;
  return `${cur === 'INR' ? '₹' : '$'}${v.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: dec,
  })}`;
}

export const SimDcaPlannerPanel: React.FC<SimDcaPlannerPanelProps> = ({
  openEnriched,
  holdingsEnriched,
  defaultSym,
  defaultSrc,
  defaultLivePrice,
  defaultCur,
  usdInr,
  simCashUsd,
  feeRatePct,
  onExecuteScaleIn,
  onPlaceLimitTranche,
  onToast,
}) => {
  const targets = useMemo<DcaTargetSummary[]>(() => {
    const list: DcaTargetSummary[] = [];
    for (const o of openEnriched) {
      list.push({
        id: o.trade.id,
        label: `Open: ${o.trade.symbol} (${o.trade.side} ${o.trade.leverage}x · Qty ${o.trade.qty})`,
        symbol: o.trade.symbol,
        source: o.trade.source,
        side: o.trade.side,
        entryPrice: o.trade.entryPrice,
        qty: o.trade.qty,
        leverage: o.trade.leverage,
        marginMode: o.trade.marginMode || 'ISOLATED',
        marginUsedUsd: o.trade.marginUsedUsd,
        currency: o.trade.currency,
        liveMark: o.mark,
        trade: o.trade,
      });
    }
    for (const hItem of holdingsEnriched) {
      const h = hItem.holding;
      list.push({
        id: `holding:${h.id}`,
        label: `Holding: ${h.symbol} (Qty ${h.qty} @ ${fmtPrice(h.avgCost, h.currency)})`,
        symbol: h.symbol,
        source: h.source,
        side: 'LONG',
        entryPrice: h.avgCost,
        qty: h.qty,
        leverage: 1,
        marginMode: 'CROSS',
        marginUsedUsd: hItem.costUsd,
        currency: h.currency,
        liveMark: hItem.mark,
        holding: h,
      });
    }
    return list;
  }, [openEnriched, holdingsEnriched]);

  const [selectedId, setSelectedId] = useState<string>('custom');
  const [customEntry, setCustomEntry] = useState<string>('');
  const [customQty, setCustomQty] = useState<string>('0.5');
  const [customLev, setCustomLev] = useState<number>(10);

  useEffect(() => {
    if (selectedId === 'custom' && targets.length > 0) {
      setSelectedId(targets[0].id);
    } else if (selectedId !== 'custom' && !targets.some((t) => t.id === selectedId)) {
      setSelectedId(targets[0]?.id || 'custom');
    }
  }, [targets, selectedId]);

  const activeTarget = useMemo(() => {
    const found = targets.find((t) => t.id === selectedId);
    if (found) return found;
    const baseEntry = Number(customEntry) > 0 ? Number(customEntry) : defaultLivePrice || 100;
    const baseQty = Number(customQty) > 0 ? Number(customQty) : 0.5;
    const div = defaultCur === 'INR' ? usdInr : 1;
    return {
      id: 'custom',
      label: `Custom: ${defaultSym}`,
      symbol: defaultSym,
      source: defaultSrc,
      side: 'LONG' as const,
      entryPrice: baseEntry,
      qty: baseQty,
      leverage: customLev,
      marginMode: 'ISOLATED' as const,
      marginUsedUsd: (baseEntry * baseQty) / div / customLev,
      currency: defaultCur,
      liveMark: defaultLivePrice || baseEntry,
    };
  }, [targets, selectedId, customEntry, customQty, customLev, defaultSym, defaultSrc, defaultLivePrice, defaultCur, usdInr]);

  useEffect(() => {
    if (!customEntry && defaultLivePrice > 0) {
      setCustomEntry(String(defaultLivePrice));
    }
  }, [defaultLivePrice, customEntry]);

  const [tranches, setTranches] = useState<TrancheInput[]>(() => [
    { id: 't1', price: '', qty: '' },
  ]);

  // Seed tranche 1 sensibly whenever target changes cleanly
  useEffect(() => {
    const ref = activeTarget.liveMark > 0 ? activeTarget.liveMark : activeTarget.entryPrice;
    if (ref <= 0) return;
    const defaultAddPrice = activeTarget.side === 'LONG' ? ref * 0.95 : ref * 1.05;
    const dec = defaultAddPrice >= 100 ? 2 : defaultAddPrice >= 1 ? 4 : 6;
    setTranches([
      {
        id: 't1',
        price: defaultAddPrice.toFixed(dec),
        qty: String(Number((activeTarget.qty * 0.5).toFixed(4)) || 0.25),
      },
    ]);
  }, [activeTarget.id]); // intentionally only reset on target switch

  const dcaResult = useMemo(() => {
    const div = activeTarget.currency === 'INR' ? usdInr : 1;
    let totalQty = activeTarget.qty;
    let totalCostInCur = activeTarget.entryPrice * activeTarget.qty;
    let addedQty = 0;
    let addedMarginUsd = 0;
    let addedFeeUsd = 0;

    const validTranches: { id: string; price: number; qty: number; marginUsd: number; feeUsd: number }[] = [];

    for (const tr of tranches) {
      const p = Number(tr.price);
      const q = Number(tr.qty);
      if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(q) || q <= 0) continue;
      const notionalUsd = (p * q) / div;
      const marginUsd = notionalUsd / activeTarget.leverage;
      const feeUsd = (notionalUsd * feeRatePct) / 100;
      totalQty += q;
      totalCostInCur += p * q;
      addedQty += q;
      addedMarginUsd += marginUsd;
      addedFeeUsd += feeUsd;
      validTranches.push({ id: tr.id, price: p, qty: q, marginUsd, feeUsd });
    }

    const newAvgPrice = totalQty > 0 ? totalCostInCur / totalQty : activeTarget.entryPrice;
    const avgShiftPct =
      activeTarget.entryPrice > 0
        ? ((newAvgPrice - activeTarget.entryPrice) / activeTarget.entryPrice) * 100
        : 0;
    const newTotalMarginUsd = activeTarget.marginUsedUsd + addedMarginUsd;
    const roundTurnFeePct = (feeRatePct * 2) / 100;
    const breakEvenPrice =
      activeTarget.side === 'LONG'
        ? newAvgPrice * (1 + roundTurnFeePct)
        : newAvgPrice * (1 - roundTurnFeePct);

    const newIsoLiq = computeIsolatedLiqPrice({
      side: activeTarget.side,
      entryPrice: newAvgPrice,
      qty: totalQty,
      leverage: activeTarget.leverage,
      marginUsedUsd: newTotalMarginUsd,
      availableCashUsd: Math.max(0, simCashUsd - addedMarginUsd),
      fxDivisor: div,
    });
    const newCrossLiq = computeCrossLiqPrice({
      side: activeTarget.side,
      entryPrice: newAvgPrice,
      qty: totalQty,
      leverage: activeTarget.leverage,
      marginUsedUsd: newTotalMarginUsd,
      availableCashUsd: Math.max(0, simCashUsd - addedMarginUsd),
      fxDivisor: div,
    });

    return {
      validTranches,
      addedQty,
      addedMarginUsd,
      addedFeeUsd,
      totalQty,
      newAvgPrice,
      avgShiftPct,
      newTotalMarginUsd,
      breakEvenPrice,
      newIsoLiq,
      newCrossLiq,
    };
  }, [activeTarget, tranches, usdInr, feeRatePct, simCashUsd]);

  const applyQuickOffset = (pctOffset: number, qtyMult: number) => {
    const base = activeTarget.liveMark > 0 ? activeTarget.liveMark : activeTarget.entryPrice;
    if (base <= 0) return;
    const targetP = activeTarget.side === 'LONG' ? base * (1 - pctOffset) : base * (1 + pctOffset);
    const dec = targetP >= 100 ? 2 : targetP >= 1 ? 4 : 6;
    const q = Number((activeTarget.qty * qtyMult).toFixed(4));
    setTranches((prev) => {
      const next = [...prev];
      if (next.length === 0) {
        return [{ id: `t_${Date.now()}`, price: targetP.toFixed(dec), qty: String(q) }];
      }
      next[0] = { ...next[0], price: targetP.toFixed(dec), qty: String(q) };
      return next;
    });
  };

  return (
    <section className="td-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              DCA &amp; Scale-In Average Price Planner
            </h2>
          </div>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Model multi-tranche scale-ins, blended entry cost, break-even shift, and updated liquidation cushion
          </p>
        </div>

        <select
          value={selectedId}
          onChange={(e) => setSelectedId(e.target.value)}
          aria-label="DCA target position"
          className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
        >
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
          <option value="custom">Custom Setup ({defaultSym})</option>
        </select>
      </div>

      {selectedId === 'custom' && (
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Current Avg Price ({defaultCur})</label>
            <input
              type="number"
              step="any"
              value={customEntry}
              onChange={(e) => setCustomEntry(e.target.value)}
              className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Current Qty</label>
            <input
              type="number"
              step="any"
              value={customQty}
              onChange={(e) => setCustomQty(e.target.value)}
              className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Leverage</label>
            <select
              value={customLev}
              onChange={(e) => setCustomLev(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            >
              {[1, 10, 25, 50, 75, 100, 150, 200, 250, 500, 1000].map((l) => (
                <option key={l} value={l}>
                  {l}x
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Add-on Tranches */}
        <div className="lg:col-span-6 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-mono text-slate-500">
              Planned Add-On Tranches (vs Live {fmtPrice(activeTarget.liveMark, activeTarget.currency)})
            </span>
            <div className="flex items-center gap-1">
              {[0.02, 0.05, 0.1].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => applyQuickOffset(pct, 1)}
                  className="px-2 py-0.5 font-mono text-[10px] rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {activeTarget.side === 'LONG' ? `-${pct * 100}%` : `+${pct * 100}%`} · 1x Qty
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            {tranches.map((tr, idx) => (
              <div
                key={tr.id}
                className="flex flex-wrap items-center gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 text-xs"
              >
                <span className="font-mono text-[11px] text-slate-400 w-7">#{idx + 1}</span>
                <div className="flex-1 min-w-[110px]">
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={tr.price}
                    onChange={(e) =>
                      setTranches((prev) =>
                        prev.map((x) => (x.id === tr.id ? { ...x, price: e.target.value } : x))
                      )
                    }
                    placeholder={`Buy price (${activeTarget.currency})`}
                    aria-label={`Tranche ${idx + 1} price`}
                    className="w-full px-2 py-1 font-mono rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                  />
                </div>
                <div className="w-28">
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={tr.qty}
                    onChange={(e) =>
                      setTranches((prev) =>
                        prev.map((x) => (x.id === tr.id ? { ...x, qty: e.target.value } : x))
                      )
                    }
                    placeholder="Add Qty"
                    aria-label={`Tranche ${idx + 1} quantity`}
                    className="w-full px-2 py-1 font-mono rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                  />
                </div>
                {Number(tr.price) > 0 && Number(tr.qty) > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onPlaceLimitTranche({
                        symbol: activeTarget.symbol,
                        source: activeTarget.source,
                        side: activeTarget.side,
                        triggerPrice: Number(tr.price),
                        qty: Number(tr.qty),
                        leverage: activeTarget.leverage,
                        marginMode: activeTarget.marginMode,
                        currency: activeTarget.currency,
                      });
                    }}
                    title="Create pending limit order for this tranche"
                    className="px-2 py-1 text-[10px] font-mono font-semibold rounded border border-blue-400/50 text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 cursor-pointer"
                  >
                    + Limit
                  </button>
                )}
                {tranches.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setTranches((prev) => prev.filter((x) => x.id !== tr.id))}
                    aria-label="Remove tranche"
                    className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {tranches.length < 4 && (
              <button
                type="button"
                onClick={() =>
                  setTranches((prev) => [
                    ...prev,
                    { id: `t_${Date.now()}_${prev.length}`, price: '', qty: '' },
                  ])
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Tranche</span>
              </button>
            )}

            {activeTarget.trade && dcaResult.addedQty > 0 && (
              <button
                type="button"
                disabled={dcaResult.addedMarginUsd + dcaResult.addedFeeUsd > simCashUsd + 0.01}
                onClick={async () => {
                  const firstTranche = dcaResult.validTranches[0];
                  if (!activeTarget.trade || !firstTranche) return;
                  const fillPrice = activeTarget.liveMark > 0 ? activeTarget.liveMark : firstTranche.price;
                  const div = activeTarget.currency === 'INR' ? usdInr : 1;
                  const totalAddNotional = (fillPrice * dcaResult.addedQty) / div;
                  const marginReq = totalAddNotional / activeTarget.leverage;
                  const feeReq = (totalAddNotional * feeRatePct) / 100;
                  await onExecuteScaleIn(
                    activeTarget.trade,
                    dcaResult.addedQty,
                    fillPrice,
                    marginReq,
                    feeReq
                  );
                  onToast?.(
                    `Scaled into ${activeTarget.symbol} (+${dcaResult.addedQty.toFixed(4)}) @ Live ${fmtPrice(fillPrice, activeTarget.currency)}`
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
              >
                <Calculator className="w-3.5 h-3.5" />
                <span>Scale In Now @ Live</span>
              </button>
            )}
          </div>
        </div>

        {/* Blended Outcome Summary */}
        <div className="lg:col-span-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3 grid grid-cols-2 sm:grid-cols-3 gap-3 font-mono tabular-nums text-xs">
          <div>
            <div className="text-[10px] text-slate-400">Current Avg Buy</div>
            <div className="font-bold text-slate-800 dark:text-slate-100 mt-0.5">
              {fmtPrice(activeTarget.entryPrice, activeTarget.currency)}
            </div>
            <div className="text-[10px] text-slate-400">Qty {activeTarget.qty}</div>
          </div>

          <div>
            <div className="text-[10px] text-slate-400">New Blended Avg</div>
            <div className="font-bold text-blue-600 dark:text-blue-400 mt-0.5">
              {fmtPrice(dcaResult.newAvgPrice, activeTarget.currency)}
            </div>
            <div
              className={`text-[10px] font-semibold ${
                (activeTarget.side === 'LONG' ? dcaResult.avgShiftPct <= 0 : dcaResult.avgShiftPct >= 0)
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {dcaResult.avgShiftPct >= 0 ? '+' : ''}
              {dcaResult.avgShiftPct.toFixed(2)}% avg shift
            </div>
          </div>

          <div>
            <div className="text-[10px] text-slate-400">New Total Qty</div>
            <div className="font-bold text-slate-800 dark:text-slate-100 mt-0.5">
              {dcaResult.totalQty >= 10 ? dcaResult.totalQty.toFixed(2) : dcaResult.totalQty.toFixed(4)}
            </div>
            <div className="text-[10px] text-slate-400">
              +{dcaResult.addedQty >= 10 ? dcaResult.addedQty.toFixed(2) : dcaResult.addedQty.toFixed(4)} added
            </div>
          </div>

          <div>
            <div className="text-[10px] text-slate-400">Add Margin Required</div>
            <div
              className={`font-bold mt-0.5 ${
                dcaResult.addedMarginUsd > simCashUsd
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {fmtUsd(dcaResult.addedMarginUsd)}
            </div>
            <div className="text-[10px] text-slate-400">
              Total margin {fmtUsd(dcaResult.newTotalMarginUsd)}
            </div>
          </div>

          <div>
            <div className="text-[10px] text-slate-400">Break-Even (w/ fees)</div>
            <div className="font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
              {fmtPrice(dcaResult.breakEvenPrice, activeTarget.currency)}
            </div>
            <div className="text-[10px] text-slate-400">
              Est. add fee {fmtUsd(dcaResult.addedFeeUsd)}
            </div>
          </div>

          <div>
            <div className="text-[10px] text-slate-400">New Est. Liquidation</div>
            <div className="font-bold text-amber-600 dark:text-amber-400 mt-0.5">
              {dcaResult.newIsoLiq != null
                ? fmtPrice(dcaResult.newIsoLiq, activeTarget.currency)
                : 'No Iso Liq (1x)'}
            </div>
            <div className="text-[10px] text-slate-400">
              Cross:{' '}
              {dcaResult.newCrossLiq != null
                ? fmtPrice(dcaResult.newCrossLiq, activeTarget.currency)
                : 'Safe / Spot'}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
