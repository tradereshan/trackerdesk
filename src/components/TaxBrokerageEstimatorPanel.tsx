import React, { useMemo, useState } from 'react';
import { Receipt } from 'lucide-react';
import { PageSheetTable } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';

export type TaxFeeMarketMode =
  | 'nse_delivery'
  | 'nse_intraday'
  | 'nse_futures'
  | 'nse_options'
  | 'crypto_perp';

interface TaxBreakdown {
  currency: 'INR' | 'USD';
  buyValue: number;
  sellValue: number;
  turnover: number;
  grossPnl: number;
  brokerage: number;
  sttCtt: number;
  exchangeTxn: number;
  sebiIpft: number;
  stampDuty: number;
  dpCharge: number;
  gst: number;
  slippageCost: number;
  fundingCost: number;
  tdsOrCapTax: number;
  totalCharges: number;
  netPnlPreTax: number;
  netPnlPostTax: number;
  breakevenPts: number;
  breakevenPct: number;
}

const MODE_LABELS: { id: TaxFeeMarketMode; label: string; hint: string }[] = [
  { id: 'nse_delivery', label: 'NSE Delivery', hint: '0.1% STT B/S + Stamp + DP' },
  { id: 'nse_intraday', label: 'NSE Intraday', hint: '₹20 max/leg + 0.025% STT Sell' },
  { id: 'nse_futures', label: 'NSE Futures', hint: '₹20/leg + 0.02% STT Sell' },
  { id: 'nse_options', label: 'NSE Options', hint: '₹20/leg + 0.1% STT Sell' },
  { id: 'crypto_perp', label: 'Crypto Perp', hint: 'Maker/Taker bps + Funding + VDA' },
];

export const TaxBrokerageEstimatorPanel: React.FC = () => {
  const [mode, setMode] = useState<TaxFeeMarketMode>('nse_intraday');
  const [side, setSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [qty, setQty] = useState<string>('100');
  const [entryPrice, setEntryPrice] = useState<string>('1450');
  const [exitPrice, setExitPrice] = useState<string>('1475');
  const [slippageBps, setSlippageBps] = useState<string>('2');

  // NSE brokerage mode
  const [nseBrokerageMode, setNseBrokerageMode] = useState<'discount' | 'zero' | 'custom_bps'>('discount');
  const [customBrokerageBps, setCustomBrokerageBps] = useState<string>('10');
  const [includeIncomeTax, setIncludeIncomeTax] = useState<boolean>(false);
  const [stcgRatePct, setStcgRatePct] = useState<string>('20');

  // Crypto perp specifics
  const [cryptoFeeBps, setCryptoFeeBps] = useState<string>('5'); // per side
  const [fundingPeriods, setFundingPeriods] = useState<string>('2');
  const [fundingRatePct, setFundingRatePct] = useState<string>('0.01');
  const [applyIndiaVda, setApplyIndiaVda] = useState<boolean>(false);

  const handleModeChange = (next: TaxFeeMarketMode) => {
    setMode(next);
    if (next === 'crypto_perp') {
      if (entryPrice === '1450') setEntryPrice('95000');
      if (exitPrice === '1475') setExitPrice('96800');
      if (qty === '100') setQty('0.1');
    } else {
      if (entryPrice === '95000') setEntryPrice('1450');
      if (exitPrice === '96800') setExitPrice('1475');
      if (qty === '0.1') setQty('100');
    }
  };

  const breakdown = useMemo<TaxBreakdown | null>(() => {
    const q = Math.max(0, Number(qty) || 0);
    const pIn = Math.max(0, Number(entryPrice) || 0);
    const pOut = Math.max(0, Number(exitPrice) || 0);
    if (q <= 0 || pIn <= 0 || pOut <= 0) return null;

    const slip = Math.max(0, Number(slippageBps) || 0) / 10000;
    const isLong = side === 'LONG';
    const buyPx = isLong ? pIn : pOut;
    const sellPx = isLong ? pOut : pIn;
    const buyValue = q * buyPx;
    const sellValue = q * sellPx;
    const turnover = buyValue + sellValue;
    const grossPnl = isLong ? (pOut - pIn) * q : (pIn - pOut) * q;
    const slippageCost = turnover * slip;

    if (mode === 'crypto_perp') {
      const feeRate = Math.max(0, Number(cryptoFeeBps) || 0) / 10000;
      const brokerage = turnover * feeRate;
      const periods = Math.max(0, Number(fundingPeriods) || 0);
      const fundRate = (Number(fundingRatePct) || 0) / 100;
      const fundingCost = buyValue * fundRate * periods;
      const totalCharges = brokerage + slippageCost + fundingCost;
      const netPnlPreTax = grossPnl - totalCharges;
      const vdaTax = applyIndiaVda && netPnlPreTax > 0 ? netPnlPreTax * 0.312 : 0; // 30% + 4% cess approx
      const netPnlPostTax = netPnlPreTax - vdaTax;
      const breakevenPts = q > 0 ? totalCharges / q : 0;
      const breakevenPct = pIn > 0 ? (breakevenPts / pIn) * 100 : 0;

      return {
        currency: 'USD',
        buyValue,
        sellValue,
        turnover,
        grossPnl,
        brokerage,
        sttCtt: 0,
        exchangeTxn: 0,
        sebiIpft: 0,
        stampDuty: 0,
        dpCharge: 0,
        gst: 0,
        slippageCost,
        fundingCost,
        tdsOrCapTax: vdaTax,
        totalCharges,
        netPnlPreTax,
        netPnlPostTax,
        breakevenPts,
        breakevenPct,
      };
    }

    // NSE India statutory schedule
    let brokerage = 0;
    if (nseBrokerageMode === 'zero') {
      brokerage = mode === 'nse_delivery' ? 0 : Math.min(20, buyValue * 0.0003) + Math.min(20, sellValue * 0.0003);
    } else if (nseBrokerageMode === 'discount') {
      if (mode === 'nse_delivery') brokerage = 0;
      else if (mode === 'nse_intraday') brokerage = Math.min(20, buyValue * 0.0003) + Math.min(20, sellValue * 0.0003);
      else brokerage = 40; // Rs 20 buy + Rs 20 sell flat for F&O
    } else {
      const bpsRate = Math.max(0, Number(customBrokerageBps) || 0) / 10000;
      brokerage = turnover * bpsRate;
    }

    let sttCtt = 0;
    let exchangeTxn = 0;
    let stampDuty = 0;
    let dpCharge = 0;

    if (mode === 'nse_delivery') {
      sttCtt = Math.round(turnover * 0.001);
      exchangeTxn = turnover * 0.0000297;
      stampDuty = Math.round(buyValue * 0.00015);
      dpCharge = 15.93;
    } else if (mode === 'nse_intraday') {
      sttCtt = Math.round(sellValue * 0.00025);
      exchangeTxn = turnover * 0.0000297;
      stampDuty = Math.round(buyValue * 0.00003);
    } else if (mode === 'nse_futures') {
      sttCtt = Math.round(sellValue * 0.0002);
      exchangeTxn = turnover * 0.0000173;
      stampDuty = Math.round(buyValue * 0.00002);
    } else if (mode === 'nse_options') {
      sttCtt = Math.round(sellValue * 0.001);
      exchangeTxn = turnover * 0.0003503;
      stampDuty = Math.round(buyValue * 0.00003);
    }

    const sebiIpft = turnover * 0.000002; // SEBI Rs 10/Cr + IPFT Rs 10/Cr
    const gst = 0.18 * (brokerage + exchangeTxn + sebiIpft);
    const totalCharges = brokerage + sttCtt + exchangeTxn + sebiIpft + stampDuty + dpCharge + gst + slippageCost;
    const netPnlPreTax = grossPnl - totalCharges;

    const taxRate = Math.min(45, Math.max(0, Number(stcgRatePct) || 0)) / 100;
    const capTax = includeIncomeTax && netPnlPreTax > 0 ? netPnlPreTax * taxRate : 0;
    const netPnlPostTax = netPnlPreTax - capTax;
    const breakevenPts = q > 0 ? totalCharges / q : 0;
    const breakevenPct = pIn > 0 ? (breakevenPts / pIn) * 100 : 0;

    return {
      currency: 'INR',
      buyValue,
      sellValue,
      turnover,
      grossPnl,
      brokerage,
      sttCtt,
      exchangeTxn,
      sebiIpft,
      stampDuty,
      dpCharge,
      gst,
      slippageCost,
      fundingCost: 0,
      tdsOrCapTax: capTax,
      totalCharges,
      netPnlPreTax,
      netPnlPostTax,
      breakevenPts,
      breakevenPct,
    };
  }, [
    mode,
    side,
    qty,
    entryPrice,
    exitPrice,
    slippageBps,
    nseBrokerageMode,
    customBrokerageBps,
    includeIncomeTax,
    stcgRatePct,
    cryptoFeeBps,
    fundingPeriods,
    fundingRatePct,
    applyIndiaVda,
  ]);

  const sheetTables = useMemo<PageSheetTable[]>(() => {
    if (!breakdown) return [];
    return [
      {
        tabName: 'Tools - Tax & Brokerage',
        description: `${mode.toUpperCase()} · ${side} · Qty ${qty}`,
        headers: ['Metric', `Value (${breakdown.currency})`],
        rows: [
          ['Turnover', Number(breakdown.turnover.toFixed(2))],
          ['Gross P&L', Number(breakdown.grossPnl.toFixed(2))],
          ['Brokerage / Trading Fee', Number(breakdown.brokerage.toFixed(2))],
          ['STT / CTT', Number(breakdown.sttCtt.toFixed(2))],
          ['Exchange + SEBI/IPFT', Number((breakdown.exchangeTxn + breakdown.sebiIpft).toFixed(2))],
          ['Stamp Duty', Number(breakdown.stampDuty.toFixed(2))],
          ['DP Charge', Number(breakdown.dpCharge.toFixed(2))],
          ['GST (18%)', Number(breakdown.gst.toFixed(2))],
          ['Slippage Impact', Number(breakdown.slippageCost.toFixed(2))],
          ['Funding Cost', Number(breakdown.fundingCost.toFixed(2))],
          ['Total Friction & Taxes', Number(breakdown.totalCharges.toFixed(2))],
          ['Net P&L (Pre-Income Tax)', Number(breakdown.netPnlPreTax.toFixed(2))],
          ['Est. Income/VDA Tax', Number(breakdown.tdsOrCapTax.toFixed(2))],
          ['Net Take-Home P&L', Number(breakdown.netPnlPostTax.toFixed(2))],
          ['Breakeven Move (pts)', Number(breakdown.breakevenPts.toFixed(4))],
        ],
      },
    ];
  }, [breakdown, mode, side, qty]);

  usePublishPageSheet('toolsCalc', sheetTables);

  const symCur = breakdown?.currency === 'USD' ? '$' : '₹';
  const fmtAmt = (val: number, signed = false) => {
    const abs = Math.abs(val).toLocaleString(breakdown?.currency === 'USD' ? 'en-US' : 'en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    if (!signed) return `${symCur}${abs}`;
    return `${val > 0 ? '+' : val < 0 ? '-' : ''}${symCur}${abs}`;
  };

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Left Inputs Card */}
      <div className="td-card p-4 lg:col-span-5 space-y-4 text-xs">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              NSE &amp; Crypto Tax / Charge Inputs
            </h2>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5">
            {(['LONG', 'SHORT'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSide(s)}
                className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold cursor-pointer ${
                  side === s
                    ? s === 'LONG'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-rose-600 text-white'
                    : 'text-slate-500'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        {/* Segment Mode Selector */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {MODE_LABELS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => handleModeChange(m.id)}
              className={`px-2.5 py-2 rounded-lg border text-left cursor-pointer transition-colors ${
                mode === m.id
                  ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900'
              }`}
            >
              <div className="font-semibold text-[11px]">{m.label}</div>
              <div className="text-[10px] text-slate-400 truncate mt-0.5">{m.hint}</div>
            </button>
          ))}
        </div>

        {/* Core Trade Inputs */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              Quantity / Units {mode === 'nse_futures' || mode === 'nse_options' ? '(Lot × Shares)' : ''}
            </label>
            <input
              type="number"
              step="any"
              min="0"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Slippage / Side (bps)</label>
            <input
              type="number"
              step="0.5"
              min="0"
              value={slippageBps}
              onChange={(e) => setSlippageBps(e.target.value)}
              className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              Entry Price ({mode === 'crypto_perp' ? 'USD' : 'INR'})
            </label>
            <input
              type="number"
              step="any"
              min="0"
              value={entryPrice}
              onChange={(e) => setEntryPrice(e.target.value)}
              className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              Exit Price ({mode === 'crypto_perp' ? 'USD' : 'INR'})
            </label>
            <input
              type="number"
              step="any"
              min="0"
              value={exitPrice}
              onChange={(e) => setExitPrice(e.target.value)}
              className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            />
          </div>
        </div>

        {/* Mode-specific Broker & Tax Controls */}
        {mode !== 'crypto_perp' ? (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">NSE Brokerage Plan</label>
                <select
                  value={nseBrokerageMode}
                  onChange={(e) => setNseBrokerageMode(e.target.value as 'discount' | 'zero' | 'custom_bps')}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                >
                  <option value="discount">Discount Broker (₹0 Del / ₹20 F&amp;O)</option>
                  <option value="zero">Zero-Brokerage Equity</option>
                  <option value="custom_bps">Custom % (bps/side)</option>
                </select>
              </div>
              {nseBrokerageMode === 'custom_bps' ? (
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Brokerage / Side (bps)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={customBrokerageBps}
                    onChange={(e) => setCustomBrokerageBps(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Est. Cap Gains Tax (%)</label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    max="45"
                    value={stcgRatePct}
                    onChange={(e) => setStcgRatePct(e.target.value)}
                    disabled={!includeIncomeTax}
                    className="w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 disabled:opacity-40"
                  />
                </div>
              )}
            </div>
            <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeIncomeTax}
                onChange={(e) => setIncludeIncomeTax(e.target.checked)}
                className="accent-blue-600"
              />
              <span>Include STCG / Business Tax estimate on net profit ({stcgRatePct}%)</span>
            </label>
          </div>
        ) : (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Fee / Side (bps)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={cryptoFeeBps}
                  onChange={(e) => setCryptoFeeBps(e.target.value)}
                  className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">8h Fundings Held</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={fundingPeriods}
                  onChange={(e) => setFundingPeriods(e.target.value)}
                  className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Funding Rate %</label>
                <input
                  type="number"
                  step="0.005"
                  value={fundingRatePct}
                  onChange={(e) => setFundingRatePct(e.target.value)}
                  className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={applyIndiaVda}
                onChange={(e) => setApplyIndiaVda(e.target.checked)}
                className="accent-blue-600"
              />
              <span>Preview India 30% VDA Tax + 4% Cess (31.2%) on profitable close</span>
            </label>
          </div>
        )}
      </div>

      {/* Right Summary & Itemized Charges */}
      <div className="td-card p-4 lg:col-span-7 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Execution Friction, Statutory Taxes &amp; Breakeven
          </h2>
          {breakdown && (
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              Turnover: {fmtAmt(breakdown.turnover)}
            </span>
          )}
        </div>

        {breakdown ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="text-[11px] text-slate-500 font-sans">Gross P&amp;L</div>
                <div
                  className={`text-base font-bold mt-0.5 ${
                    breakdown.grossPnl >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {fmtAmt(breakdown.grossPnl, true)}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="text-[11px] text-slate-500 font-sans">Charges &amp; Slippage</div>
                <div className="text-base font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                  -{fmtAmt(breakdown.totalCharges)}
                </div>
                <div className="text-[10px] text-slate-400">
                  {breakdown.turnover > 0 ? ((breakdown.totalCharges / breakdown.turnover) * 100).toFixed(3) : '0'}% of turnover
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="text-[11px] text-slate-500 font-sans">Breakeven Move</div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  +{breakdown.breakevenPts.toFixed(breakdown.currency === 'USD' && breakdown.breakevenPts < 1 ? 4 : 2)}
                </div>
                <div className="text-[10px] text-slate-400">
                  {breakdown.breakevenPct.toFixed(3)}% from entry
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="text-[11px] text-slate-500 font-sans">Net Take-Home P&amp;L</div>
                <div
                  className={`text-base font-bold mt-0.5 ${
                    breakdown.netPnlPostTax >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {fmtAmt(breakdown.netPnlPostTax, true)}
                </div>
                {breakdown.tdsOrCapTax > 0 && (
                  <div className="text-[10px] text-slate-400">
                    After {fmtAmt(breakdown.tdsOrCapTax)} tax
                  </div>
                )}
              </div>
            </div>

            <div className="border border-slate-100 dark:border-slate-800 rounded-lg overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2 px-3 text-left font-medium">Cost Component</th>
                    <th className="py-2 px-3 text-right font-medium">Amount ({breakdown.currency})</th>
                    <th className="py-2 px-3 text-right font-medium">Share of Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                  {[
                    { name: 'Brokerage / Exchange Execution Fee', val: breakdown.brokerage },
                    { name: 'STT / CTT (Securities Transaction Tax)', val: breakdown.sttCtt },
                    { name: 'Exchange Transaction + SEBI / IPFT Fees', val: breakdown.exchangeTxn + breakdown.sebiIpft },
                    { name: 'Stamp Duty (Buy Side)', val: breakdown.stampDuty },
                    { name: 'DP Depository Sell Charge', val: breakdown.dpCharge },
                    { name: 'GST (18% on Brokerage & Exchange)', val: breakdown.gst },
                    { name: 'Estimated Orderbook Slippage', val: breakdown.slippageCost },
                    { name: 'Perpetual Funding Cost', val: breakdown.fundingCost },
                  ]
                    .filter((item) => item.val > 0 || item.name.startsWith('Brokerage'))
                    .map((item) => (
                      <tr key={item.name} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                        <td className="py-1.5 px-3 font-sans text-slate-700 dark:text-slate-300">{item.name}</td>
                        <td className="py-1.5 px-3 text-right">{fmtAmt(item.val)}</td>
                        <td className="py-1.5 px-3 text-right text-slate-400">
                          {breakdown.totalCharges > 0
                            ? `${((item.val / breakdown.totalCharges) * 100).toFixed(1)}%`
                            : '0.0%'}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="py-10 text-center text-xs text-slate-400">
            Enter valid positive quantity, entry price, and exit price to compute full tax and brokerage friction.
          </div>
        )}
      </div>
    </section>
  );
};
