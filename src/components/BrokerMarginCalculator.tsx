import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Gauge,
  RefreshCw,
  Scale,
  Settings2,
} from 'lucide-react';
import { BrokerAssetRate, BrokerProfile, FastInfoRow } from '../types';
import { binanceRest } from '../services/marketApi';
import {
  BROKER_ASSET_DEFAULTS,
  BROKERS_UPDATED_EVENT,
  computePositionMetrics,
  evaluateBrokerFormula,
  inferBrokerAssetCategory,
  readActiveBrokerId,
  readBrokerProfiles,
  resolveAssetContractRate,
  simulateBrokerTrade,
  writeActiveBrokerId,
} from '../utils/brokerConfig';
import { readStorageJson, writeStorageJson } from '../utils/format';

interface BrokerMarginCalculatorProps {
  snapshotRows: FastInfoRow[];
  onOpenBrokerConfig?: () => void;
  onToast?: (msg: string) => void;
}

const LOT_PRESETS = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1];
const CAPITAL_PRESETS = [100, 250, 500, 1000, 5000];
const CALC_PREFS_KEY = 'trackerdesk-margin-calc-prefs-v1';

function fmtUsd(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '$0.00';
  return `$${v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export const BrokerMarginCalculator: React.FC<BrokerMarginCalculatorProps> = ({
  snapshotRows,
  onOpenBrokerConfig,
  onToast,
}) => {
  const [brokers, setBrokers] = useState<BrokerProfile[]>(() => readBrokerProfiles());
  const [selectedBrokerId, setSelectedBrokerId] = useState<string>(() => readActiveBrokerId());

  const [assetMode, setAssetMode] = useState<'rule' | 'custom'>(() => {
    const sv = readStorageJson<Record<string, unknown> | null>(CALC_PREFS_KEY, null);
    return sv?.assetMode === 'custom' ? 'custom' : 'rule';
  });
  const [assetSym, setAssetSym] = useState<string>(() => {
    const sv = readStorageJson<Record<string, unknown> | null>(CALC_PREFS_KEY, null);
    return typeof sv?.assetSym === 'string' && sv.assetSym.trim()
      ? sv.assetSym.trim().toUpperCase()
      : 'XAUTUSDT';
  });
  const [customSymInput, setCustomSymInput] = useState<string>(() => {
    const sv = readStorageJson<Record<string, unknown> | null>(CALC_PREFS_KEY, null);
    return typeof sv?.customSymInput === 'string' && sv.customSymInput.trim()
      ? sv.customSymInput.trim().toUpperCase()
      : 'ETHUSDT';
  });
  const [customCategory, setCustomCategory] = useState<'crypto' | 'metal' | 'crude'>(() => {
    const sv = readStorageJson<Record<string, unknown> | null>(CALC_PREFS_KEY, null);
    return sv?.customCategory === 'metal' || sv?.customCategory === 'crude' ? sv.customCategory : 'crypto';
  });

  const [priceInput, setPriceInput] = useState<string>('2700');
  const [qtyInput, setQtyInput] = useState<string>('0.01');
  const [capitalInput, setCapitalInput] = useState<string>('100');
  const [moveInput, setMoveInput] = useState<string>('5');
  const [holdDaysInput, setHoldDaysInput] = useState<string>('0');
  const [syncingPrice, setSyncingPrice] = useState<boolean>(false);
  const [priceSourceLabel, setPriceSourceLabel] = useState<string>('Default sample');

  // Sync with global broker updates (Dana / Shark edits or active broker switches)
  useEffect(() => {
    const syncBrokers = () => {
      setBrokers(readBrokerProfiles());
      setSelectedBrokerId(readActiveBrokerId());
    };
    window.addEventListener(BROKERS_UPDATED_EVENT, syncBrokers);
    return () => window.removeEventListener(BROKERS_UPDATED_EVENT, syncBrokers);
  }, []);

  useEffect(() => {
    writeStorageJson(CALC_PREFS_KEY, { assetMode, assetSym, customSymInput, customCategory });
  }, [assetMode, assetSym, customSymInput, customCategory]);

  const currentBroker = useMemo(() => {
    return brokers.find((b) => b.id === selectedBrokerId) || brokers[0];
  }, [brokers, selectedBrokerId]);

  const ruleAssets = useMemo(() => {
    return Object.values(currentBroker.assetRates);
  }, [currentBroker]);

  const effectiveSymbol = useMemo(() => {
    if (assetMode === 'custom') {
      const clean = customSymInput.trim().toUpperCase();
      return clean || 'CUSTOM';
    }
    return assetSym;
  }, [assetMode, customSymInput, assetSym]);

  const effectiveCategory = useMemo<'crypto' | 'metal' | 'crude'>(() => {
    if (assetMode === 'custom') return customCategory;
    return BROKER_ASSET_DEFAULTS[effectiveSymbol]?.category || inferBrokerAssetCategory(effectiveSymbol);
  }, [assetMode, customCategory, effectiveSymbol]);

  const lookupSnapshotPrice = useCallback(
    (sym: string): number | null => {
      const upper = sym.toUpperCase();
      const candidates = [upper, upper.replace(/USDT$/, '=F'), upper === 'CLUSDT' ? 'CL=F' : '']
        .filter(Boolean);
      for (const c of candidates) {
        const hit = snapshotRows.find(
          (r) => r.status === 'ok' && r.symbol.toUpperCase() === c && Number(r.price) > 0
        );
        if (hit) return Number(hit.price);
      }
      return null;
    },
    [snapshotRows]
  );

  const handleSyncLivePrice = useCallback(
    async (targetSym: string, quiet = false) => {
      const upper = targetSym.trim().toUpperCase();
      if (!upper) return;

      const snapPx = lookupSnapshotPrice(upper);
      if (snapPx && snapPx > 0) {
        setPriceInput(String(snapPx));
        setPriceSourceLabel('Live Snapshot');
        if (!quiet) onToast?.(`Synced ${upper} price (${fmtUsd(snapPx)}) from live snapshot.`);
        return;
      }

      if (/^[A-Z0-9]{2,15}USDT$/.test(upper) && upper !== 'CLUSDT') {
        setSyncingPrice(true);
        try {
          const t = await binanceRest<{ price: string }>('spot', `/ticker/price?symbol=${upper}`);
          const px = Number(t.price);
          if (Number.isFinite(px) && px > 0) {
            setPriceInput(String(px));
            setPriceSourceLabel('Binance Spot Live');
            if (!quiet) onToast?.(`Synced live ${upper} price: ${fmtUsd(px)}`);
            return;
          }
        } catch {
          // fall back silently
        } finally {
          setSyncingPrice(false);
        }
      }

      const sample = BROKER_ASSET_DEFAULTS[upper];
      if (sample) {
        setPriceInput(String(sample.price));
        setPriceSourceLabel('Sample Reference');
        if (!quiet) onToast?.(`Loaded reference price ${fmtUsd(sample.price)} for ${upper}.`);
      } else if (!quiet) {
        onToast?.(`No live quote found for ${upper} — enter price manually.`);
      }
    },
    [lookupSnapshotPrice, onToast]
  );

  const handleSelectAssetOption = (val: string) => {
    if (val === '__custom__') {
      setAssetMode('custom');
      setCustomCategory(inferBrokerAssetCategory(customSymInput));
      setPriceSourceLabel('Custom Input');
      return;
    }
    setAssetMode('rule');
    setAssetSym(val);
    const sample = BROKER_ASSET_DEFAULTS[val];
    const snapPx = lookupSnapshotPrice(val);
    if (snapPx && snapPx > 0) {
      setPriceInput(String(snapPx));
      setPriceSourceLabel('Live Snapshot');
    } else if (sample) {
      setPriceInput(String(sample.price));
      setPriceSourceLabel('Default Reference');
    }
    if (sample) {
      setMoveInput(String(sample.change));
    } else {
      const resolved = resolveAssetContractRate(currentBroker, val, inferBrokerAssetCategory(val));
      setMoveInput(String(resolved.pointsPerDollarAt001));
    }
  };

  // Seed initial live price once if snapshot already available
  useEffect(() => {
    if (assetMode === 'rule') {
      const snapPx = lookupSnapshotPrice(assetSym);
      if (snapPx && snapPx > 0 && priceSourceLabel === 'Default sample') {
        setPriceInput(String(snapPx));
        setPriceSourceLabel('Live Snapshot');
      }
    }
  }, [assetMode, assetSym, lookupSnapshotPrice, priceSourceLabel]);

  const handleSelectBroker = (brokerId: string) => {
    setSelectedBrokerId(brokerId);
    writeActiveBrokerId(brokerId);
    const chosen = brokers.find((b) => b.id === brokerId);
    if (chosen) {
      onToast?.(`Active margin calculator broker switched to ${chosen.name}.`);
    }
  };

  const priceNum = Math.max(0.000001, Number(priceInput) || 0);
  const qtyNum = Math.max(0.001, Number(qtyInput) || 0.01);
  const capitalNum = Math.max(1, Number(capitalInput) || 100);
  const moveNum = Number.isFinite(Number(moveInput)) ? Number(moveInput) : 1;
  const holdDaysNum = Math.max(0, Math.floor(Number(holdDaysInput) || 0));

  const resolvedRule = useMemo(
    () => resolveAssetContractRate(currentBroker, effectiveSymbol, effectiveCategory),
    [currentBroker, effectiveSymbol, effectiveCategory]
  );

  const marginFormulaCheck = useMemo(
    () =>
      evaluateBrokerFormula(resolvedRule.marginFormula, {
        price: priceNum,
        qty: qtyNum,
        change: moveNum,
      }),
    [resolvedRule.marginFormula, priceNum, qtyNum, moveNum]
  );

  const returnFormulaCheck = useMemo(
    () =>
      evaluateBrokerFormula(resolvedRule.returnFormula, {
        price: priceNum,
        qty: qtyNum,
        change: moveNum,
      }),
    [resolvedRule.returnFormula, priceNum, qtyNum, moveNum]
  );

  const activeSim = useMemo(
    () =>
      simulateBrokerTrade({
        broker: currentBroker,
        symbol: effectiveSymbol,
        category: effectiveCategory,
        price: priceNum,
        priceChange: moveNum,
        lotSize: qtyNum,
        holdDays: holdDaysNum,
      }),
    [currentBroker, effectiveSymbol, effectiveCategory, priceNum, moveNum, qtyNum, holdDaysNum]
  );

  const activeMetrics = useMemo(
    () =>
      computePositionMetrics({
        broker: currentBroker,
        symbol: effectiveSymbol,
        category: effectiveCategory,
        entryPrice: priceNum,
        lotSize: qtyNum,
      }),
    [currentBroker, effectiveSymbol, effectiveCategory, priceNum, qtyNum]
  );

  // Per-0.01 margin so we can compute max affordable lots cleanly
  const per001Metrics = useMemo(
    () =>
      computePositionMetrics({
        broker: currentBroker,
        symbol: effectiveSymbol,
        category: effectiveCategory,
        entryPrice: priceNum,
        lotSize: 0.01,
      }),
    [currentBroker, effectiveSymbol, effectiveCategory, priceNum]
  );

  const totalCostUsd = activeSim.estChargesUsd + activeSim.swapUsd;
  const totalCapitalCommitted = activeSim.marginBlockedUsd + totalCostUsd;
  const remainingFreeMargin = capitalNum - totalCapitalCommitted;
  const marginUsedPct = (activeSim.marginBlockedUsd / capitalNum) * 100;
  const feesUsedPct = (totalCostUsd / capitalNum) * 100;
  const freeMarginPct = Math.max(0, 100 - marginUsedPct - feesUsedPct);
  const effectiveLeverage =
    activeSim.marginBlockedUsd > 0 ? activeMetrics.notionalUsd / activeSim.marginBlockedUsd : 0;
  const pointsForOneDollar =
    activeSim.dollarPerPoint > 0 ? 1 / activeSim.dollarPerPoint : 0;
  const maxAffordableLots =
    per001Metrics.marginBlockedUsd > 0
      ? Math.floor((capitalNum / per001Metrics.marginBlockedUsd) * 0.01 * 100) / 100
      : 0;

  // Cross-broker visual comparison across all configured brokers
  const crossBrokerComparisons = useMemo(() => {
    const rows = brokers.map((b) => {
      const sim = simulateBrokerTrade({
        broker: b,
        symbol: effectiveSymbol,
        category: effectiveCategory,
        price: priceNum,
        priceChange: moveNum,
        lotSize: qtyNum,
        holdDays: holdDaysNum,
      });
      const metrics = computePositionMetrics({
        broker: b,
        symbol: effectiveSymbol,
        category: effectiveCategory,
        entryPrice: priceNum,
        lotSize: qtyNum,
      });
      return { broker: b, sim, metrics };
    });
    const maxMargin = Math.max(0.01, ...rows.map((r) => r.sim.marginBlockedUsd));
    return rows.map((r) => ({
      ...r,
      barPct: Math.min(100, (r.sim.marginBlockedUsd / maxMargin) * 100),
    }));
  }, [brokers, effectiveSymbol, effectiveCategory, priceNum, moveNum, qtyNum, holdDaysNum]);

  const substitutedFormulaText = useMemo(() => {
    return resolvedRule.marginFormula
      .replace(/\b(price|px|p)\b/gi, priceNum.toLocaleString('en-US', { maximumFractionDigits: 4 }))
      .replace(/\b(lots|lot|qty|q)\b/gi, String(qtyNum))
      .replace(/\b(change|chg|diff|move|delta|pts|pt)\b/gi, String(moveNum));
  }, [resolvedRule.marginFormula, priceNum, qtyNum, moveNum]);

  const utilStatus = useMemo(() => {
    if (remainingFreeMargin < 0) {
      return {
        label: `Insufficient Capital · Short ${fmtUsd(Math.abs(remainingFreeMargin))}`,
        tone: 'text-rose-600 dark:text-rose-400',
        isOver: true,
      };
    }
    if (marginUsedPct + feesUsedPct >= 70) {
      return {
        label: `High Utilization · ${(marginUsedPct + feesUsedPct).toFixed(1)}% Committed`,
        tone: 'text-amber-600 dark:text-amber-400',
        isOver: false,
      };
    }
    if (marginUsedPct + feesUsedPct >= 35) {
      return {
        label: `Moderate Allocation · ${(marginUsedPct + feesUsedPct).toFixed(1)}% Committed`,
        tone: 'text-blue-600 dark:text-blue-400',
        isOver: false,
      };
    }
    return {
      label: `Healthy Buffer · ${(marginUsedPct + feesUsedPct).toFixed(2)}% Committed`,
      tone: 'text-emerald-600 dark:text-emerald-400',
      isOver: false,
    };
  }, [remainingFreeMargin, marginUsedPct, feesUsedPct]);

  const ctrlClass =
    'px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500';

  const sliderMax = Math.max(1, Math.ceil(qtyNum * 2) / 2);

  return (
    <div className="space-y-4">
      {/* Top Header + Broker Selection Strip */}
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Visual Broker Margin &amp; Return Calculator
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select a broker (Dana, Shark, or custom), choose an asset &amp; quantity, and inspect exact margin blocked from your saved rules.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs">
              <span className="text-slate-500 dark:text-slate-400 font-medium">Broker</span>
              <select
                value={currentBroker.id}
                onChange={(e) => handleSelectBroker(e.target.value)}
                aria-label="Select broker for margin calculation"
                className={`${ctrlClass} font-semibold`}
              >
                {brokers.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>

            {onOpenBrokerConfig && (
              <button
                type="button"
                onClick={onOpenBrokerConfig}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5 text-blue-500" />
                <span>Edit Broker Formulae</span>
              </button>
            )}
          </div>
        </div>

        {/* Broker Quick Selector Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          {brokers.map((b) => {
            const active = b.id === currentBroker.id;
            const ruleForAsset = resolveAssetContractRate(b, effectiveSymbol, effectiveCategory);
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => handleSelectBroker(b.id)}
                className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/35'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    {b.name}
                  </span>
                  <span
                    className={`text-[10px] font-mono font-semibold ${
                      active
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {active ? 'Selected' : 'Select'}
                  </span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
                  {effectiveSymbol}: {ruleForAsset.marginFormula}
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                  Fee ${b.feePer001LotUsd.toFixed(2)}/0.01 · {b.roundTurnPct.toFixed(2)}% RT · Swap ${b.swapDailyPer001Usd.toFixed(2)}/d
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Main Split Workspace: Inputs (left) + Visual Margin Breakdown (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Asset, Price, Lot Quantity & Capital Controls */}
        <section className="td-card p-4 lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Position Inputs
            </h3>
            <span className="text-[11px] font-mono text-slate-400">{priceSourceLabel}</span>
          </div>

          {/* Asset Selector */}
          <div className="space-y-2">
            <label className="block space-y-1 text-xs">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Trading Asset ({currentBroker.name} Rules)
              </span>
              <select
                value={assetMode === 'custom' ? '__custom__' : assetSym}
                onChange={(e) => handleSelectAssetOption(e.target.value)}
                aria-label="Select trading asset"
                className={`${ctrlClass} w-full font-mono font-semibold`}
              >
                {ruleAssets.map((a: BrokerAssetRate) => (
                  <option key={a.symbol} value={a.symbol}>
                    {a.label} · {a.symbol}
                  </option>
                ))}
                <option value="__custom__">Custom Ticker (Category Fallback)…</option>
              </select>
            </label>

            {assetMode === 'custom' && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <label className="space-y-1 text-xs">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Ticker</span>
                  <input
                    type="text"
                    value={customSymInput}
                    onChange={(e) => {
                      const next = e.target.value.toUpperCase();
                      setCustomSymInput(next);
                      setCustomCategory(inferBrokerAssetCategory(next));
                    }}
                    placeholder="e.g. ETHUSDT"
                    className={`${ctrlClass} w-full font-mono font-bold uppercase`}
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Category</span>
                  <select
                    value={customCategory}
                    onChange={(e) =>
                      setCustomCategory(e.target.value as 'crypto' | 'metal' | 'crude')
                    }
                    className={`${ctrlClass} w-full font-mono`}
                  >
                    <option value="crypto">Crypto</option>
                    <option value="metal">Metal</option>
                    <option value="crude">Crude / Energy</option>
                  </select>
                </label>
              </div>
            )}
          </div>

          {/* Entry Price + Live Sync */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Entry Price (price)</span>
              <button
                type="button"
                disabled={syncingPrice}
                onClick={() => handleSyncLivePrice(effectiveSymbol, false)}
                className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${syncingPrice ? 'animate-spin' : ''}`} />
                <span>Sync Live Price</span>
              </button>
            </div>
            <input
              type="number"
              min="0.0001"
              step="any"
              value={priceInput}
              onChange={(e) => {
                setPriceInput(e.target.value);
                setPriceSourceLabel('Manual Input');
              }}
              className={`${ctrlClass} w-full font-mono text-sm font-bold`}
            />
          </div>

          {/* Quantity (Lot Size) with Slider + Presets */}
          <div className="space-y-2 pt-1 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Quantity / Lot Size (qty)
              </span>
              <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                {qtyNum.toLocaleString('en-US', { maximumFractionDigits: 3 })} lots
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <input
                type="number"
                min="0.001"
                step="0.01"
                value={qtyInput}
                onChange={(e) => setQtyInput(e.target.value)}
                aria-label="Quantity in lots"
                className={`${ctrlClass} w-28 font-mono font-bold`}
              />
              <input
                type="range"
                min={0.01}
                max={sliderMax}
                step={0.01}
                value={Math.min(sliderMax, qtyNum)}
                onChange={(e) => setQtyInput(e.target.value)}
                aria-label="Quantity slider"
                className="flex-1 accent-blue-600 cursor-pointer"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {LOT_PRESETS.map((lot) => {
                const isSelected = Math.abs(qtyNum - lot) < 1e-6;
                return (
                  <button
                    key={lot}
                    type="button"
                    onClick={() => setQtyInput(String(lot))}
                    className={`px-2 py-0.5 rounded font-mono text-[11px] border cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-600 text-white border-blue-600 font-bold'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {lot}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Account Equity + Expected Price Move + Hold Days */}
          <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>Account Capital ($)</span>
                <span className="font-mono">Max Affordable: {maxAffordableLots.toFixed(2)} lot</span>
              </div>
              <input
                type="number"
                min="1"
                step="any"
                value={capitalInput}
                onChange={(e) => setCapitalInput(e.target.value)}
                className={`${ctrlClass} w-full font-mono font-bold`}
              />
              <div className="flex flex-wrap gap-1">
                {CAPITAL_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCapitalInput(String(c))}
                    className={`px-2 py-0.5 rounded font-mono text-[11px] border cursor-pointer transition-colors ${
                      Math.abs(capitalNum - c) < 1e-6
                        ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 border-slate-800 dark:border-slate-200 font-bold'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    ${c.toLocaleString('en-US')}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Test Move (change)
                </span>
                <input
                  type="number"
                  step="any"
                  value={moveInput}
                  onChange={(e) => setMoveInput(e.target.value)}
                  className={`${ctrlClass} w-full font-mono font-semibold`}
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Hold Days (Swap)
                </span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={holdDaysInput}
                  onChange={(e) => setHoldDaysInput(e.target.value)}
                  className={`${ctrlClass} w-full font-mono font-semibold`}
                />
              </label>
            </div>
          </div>
        </section>

        {/* Right: Visual Margin Output, Capital Allocation Bar, & Formula Trace */}
        <section className="td-card p-4 lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gauge className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {currentBroker.name} · {effectiveSymbol} Margin &amp; Risk Readout
              </h3>
            </div>
            <span className={`inline-flex items-center gap-1 text-xs font-mono font-semibold ${utilStatus.tone}`}>
              {utilStatus.isOver ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{utilStatus.label}</span>
            </span>
          </div>

          {/* Hero Margin Block + Formula Equation Trace */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Margin Blocked Requirement
                </div>
                <div className="text-2xl sm:text-3xl font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {fmtUsd(activeSim.marginBlockedUsd)}
                </div>
              </div>

              <div className="text-left sm:text-right font-mono tabular-nums space-y-0.5">
                <div className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                  {effectiveLeverage.toFixed(1)}x Effective Leverage
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Notional {fmtUsd(activeMetrics.notionalUsd)} · Divisor /{activeMetrics.marginDivisor}
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Rule Formula:</span>
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  {resolvedRule.marginFormula}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Evaluated:</span>
                <span className="tabular-nums">
                  {substitutedFormulaText} ={' '}
                  <strong className="text-blue-600 dark:text-blue-400">
                    {fmtUsd(activeSim.marginBlockedUsd)}
                  </strong>
                </span>
              </div>
              {!marginFormulaCheck.ok && (
                <div className="text-rose-600 dark:text-rose-400">
                  Formula error: {marginFormulaCheck.error} (using divisor fallback)
                </div>
              )}
            </div>
          </div>

          {/* Visual Capital Allocation Segmented Bar */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
              <span className="font-sans font-semibold text-slate-700 dark:text-slate-200">
                Capital Allocation ({fmtUsd(capitalNum, 0)} Account)
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                {remainingFreeMargin >= 0
                  ? `Free Margin: ${fmtUsd(remainingFreeMargin)}`
                  : `Over Capital by ${fmtUsd(Math.abs(remainingFreeMargin))}`}
              </span>
            </div>

            <div
              className="h-4 w-full rounded-md overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 flex"
              role="img"
              aria-label={`Capital allocation: ${marginUsedPct.toFixed(1)}% margin, ${feesUsedPct.toFixed(1)}% charges, ${freeMarginPct.toFixed(1)}% free margin`}
            >
              {remainingFreeMargin < 0 ? (
                <>
                  <div
                    className="bg-rose-600 dark:bg-rose-500 transition-all duration-200"
                    style={{ width: '100%' }}
                    title={`Margin + Fees exceed capital (${(marginUsedPct + feesUsedPct).toFixed(1)}%)`}
                  />
                </>
              ) : (
                <>
                  <div
                    className="bg-blue-600 dark:bg-blue-500 transition-all duration-200"
                    style={{ width: `${Math.min(100, marginUsedPct).toFixed(2)}%` }}
                    title={`Blocked Margin: ${fmtUsd(activeSim.marginBlockedUsd)} (${marginUsedPct.toFixed(1)}%)`}
                  />
                  {feesUsedPct > 0 && (
                    <div
                      className="bg-amber-500 transition-all duration-200"
                      style={{
                        width: `${Math.min(100 - marginUsedPct, feesUsedPct).toFixed(2)}%`,
                      }}
                      title={`Fees + Swap: ${fmtUsd(totalCostUsd)} (${feesUsedPct.toFixed(2)}%)`}
                    />
                  )}
                  <div
                    className="bg-emerald-500/80 dark:bg-emerald-500/65 transition-all duration-200"
                    style={{ width: `${freeMarginPct.toFixed(2)}%` }}
                    title={`Remaining Free Margin: ${fmtUsd(remainingFreeMargin)} (${freeMarginPct.toFixed(1)}%)`}
                  />
                </>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
              <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 shrink-0" />
                <span className="truncate">
                  Margin {marginUsedPct.toFixed(1)}% ({fmtUsd(activeSim.marginBlockedUsd)})
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 shrink-0" />
                <span className="truncate">
                  Charges {feesUsedPct.toFixed(2)}% ({fmtUsd(totalCostUsd)})
                </span>
              </div>
              <div className="flex items-center justify-end gap-1.5 text-slate-600 dark:text-slate-300">
                <span
                  className={`w-2.5 h-2.5 rounded-sm shrink-0 ${
                    remainingFreeMargin >= 0 ? 'bg-emerald-500' : 'bg-rose-600'
                  }`}
                />
                <span className="truncate">
                  {remainingFreeMargin >= 0
                    ? `Free ${freeMarginPct.toFixed(1)}%`
                    : `Short ${fmtUsd(Math.abs(remainingFreeMargin))}`}
                </span>
              </div>
            </div>
          </div>

          {/* 4-Column Return, Fee & Risk Metrics Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums text-xs pt-1">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                Return / 1.0 Move
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {fmtUsd(activeSim.dollarPerPoint, 4)}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {pointsForOneDollar.toFixed(2)} pts = $1
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                P&amp;L for {moveNum >= 0 ? '+' : ''}
                {moveNum} Move
              </div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  activeSim.netReturnUsd >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {activeSim.netReturnUsd >= 0 ? '+' : ''}
                {fmtUsd(activeSim.netReturnUsd)}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {returnFormulaCheck.ok
                  ? `ROE ${activeSim.roePct >= 0 ? '+' : ''}${activeSim.roePct.toFixed(1)}%`
                  : 'Return formula err'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                Round-Turn Fees
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {fmtUsd(activeSim.estChargesUsd)}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                Swap ({holdDaysNum}d): {fmtUsd(activeSim.swapUsd)}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                ${currentBroker.defaultSlCapUsd} Cap Stop Dist
              </div>
              <div className="text-sm font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                ±
                {(activeSim.dollarPerPoint > 0
                  ? currentBroker.defaultSlCapUsd / activeSim.dollarPerPoint
                  : 0
                ).toLocaleString('en-US', { maximumFractionDigits: 2 })}{' '}
                pts
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                Return rule: {resolvedRule.returnFormula}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Bottom Visual Comparison Chart Across Brokers (Dana vs Shark vs Custom) */}
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Cross-Broker Margin &amp; Cost Comparison ({effectiveSymbol} · {qtyNum} lots @ {fmtUsd(priceNum)})
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Click any broker row to inspect its formula and capital usage above.
            </p>
          </div>
        </div>

        <div className="space-y-2.5">
          {crossBrokerComparisons.map(({ broker, sim, barPct }) => {
            const selected = broker.id === currentBroker.id;
            const totalFee = sim.estChargesUsd + sim.swapUsd;
            return (
              <button
                key={broker.id}
                type="button"
                onClick={() => handleSelectBroker(broker.id)}
                className={`w-full text-left rounded-lg border p-3 transition-colors cursor-pointer space-y-2 ${
                  selected
                    ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/25'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      {broker.name}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {sim.marginFormula}
                    </span>
                    {selected && (
                      <span className="font-mono text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                        · Active
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                    <span>
                      Margin:{' '}
                      <strong className="text-slate-900 dark:text-slate-100">
                        {fmtUsd(sim.marginBlockedUsd)}
                      </strong>
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Fees+Swap: {fmtUsd(totalFee)}
                    </span>
                    <span
                      className={`font-bold ${
                        sim.netReturnUsd >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      Net ({moveNum >= 0 ? '+' : ''}
                      {moveNum}): {sim.netReturnUsd >= 0 ? '+' : ''}
                      {fmtUsd(sim.netReturnUsd)}
                    </span>
                  </div>
                </div>

                {/* Proportional Visual Margin Bar */}
                <div className="h-2 w-full rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      selected
                        ? 'bg-blue-600 dark:bg-blue-500'
                        : 'bg-slate-400 dark:bg-slate-600'
                    }`}
                    style={{ width: `${Math.max(2, barPct).toFixed(1)}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
