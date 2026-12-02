import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Plus,
  RotateCcw,
  Settings2,
  Trash2,
} from 'lucide-react';
import { BrokerAssetRate, BrokerProfile, FastInfoRow } from '../types';
import { ASSETS } from '../services/symbols';
import {
  BROKER_ASSET_DEFAULTS,
  BROKERS_UPDATED_EVENT,
  defaultMarginFormula,
  defaultReturnFormula,
  evaluateBrokerFormula,
  getDefaultBrokerById,
  inferBrokerAssetCategory,
  readActiveBrokerId,
  readBrokerProfiles,
  simulateBrokerTrade,
  writeActiveBrokerId,
  writeBrokerProfiles,
} from '../utils/brokerConfig';

interface BrokerConfigurationSectionProps {
  snapshotRows: FastInfoRow[];
  activeSym?: string;
  onToast?: (msg: string) => void;
}

const FORMULA_PRESETS: {
  id: string;
  name: string;
  marginFormula: string;
  returnFormula: string;
}[] = [
  {
    id: 'minigold',
    name: 'MiniGold (Margin ÷25 · $5→$1)',
    marginFormula: 'price * qty / 25',
    returnFormula: 'change * (qty / 0.01) / 5',
  },
  {
    id: 'btc',
    name: 'BTC (Margin ÷250 · $100→$1)',
    marginFormula: 'price * qty / 250',
    returnFormula: 'change * (qty / 0.01) / 100',
  },
  {
    id: 'zec',
    name: 'ZEC (Margin = Px×Qty · 1:1)',
    marginFormula: 'price * qty',
    returnFormula: 'change * (qty / 0.01)',
  },
  {
    id: 'sol_crude',
    name: 'SOL / Crude (Margin ÷0.5 · 1:1)',
    marginFormula: 'price * qty / 0.5',
    returnFormula: 'change * (qty / 0.01)',
  },
];

export const BrokerConfigurationSection: React.FC<BrokerConfigurationSectionProps> = ({
  snapshotRows,
  onToast,
}) => {
  const [brokers, setBrokers] = useState<BrokerProfile[]>(readBrokerProfiles);
  const [activeBrokerId, setActiveBrokerId] = useState<string>(readActiveBrokerId);
  const [selectedBrokerId, setSelectedBrokerId] = useState<string>(readActiveBrokerId);
  const [newBrokerName, setNewBrokerName] = useState('');

  // Add asset formula row state
  const [newAssetSym, setNewAssetSym] = useState('');
  const [newAssetLabel, setNewAssetLabel] = useState('');
  const [newMarginFormula, setNewMarginFormula] = useState('price * qty / 25');
  const [newReturnFormula, setNewReturnFormula] = useState('change * (qty / 0.01) / 5');

  // Sandbox tester state
  const [testAssetSym, setTestAssetSym] = useState('XAUTUSDT');
  const [testPriceInput, setTestPriceInput] = useState('2700');
  const [testChangeInput, setTestChangeInput] = useState('5');
  const [testQtyInput, setTestQtyInput] = useState('0.01');
  const [testHoldDaysInput, setTestHoldDaysInput] = useState('0');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const handleExternalSync = () => {
      const fresh = readBrokerProfiles();
      const freshActive = readActiveBrokerId();
      setBrokers(fresh);
      setActiveBrokerId(freshActive);
      setDirty(false);
    };
    window.addEventListener(BROKERS_UPDATED_EVENT, handleExternalSync);
    return () => window.removeEventListener(BROKERS_UPDATED_EVENT, handleExternalSync);
  }, []);

  const currentBroker = useMemo(
    () => brokers.find((b) => b.id === selectedBrokerId) || brokers[0],
    [brokers, selectedBrokerId]
  );

  // Build lookup of any live prices matching snapshotRows
  const liveSnapshotPriceMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of snapshotRows) {
      if (r.status !== 'ok') continue;
      const p = Number(r.price);
      if (!Number.isFinite(p) || p <= 0) continue;
      map.set(r.symbol.toUpperCase(), p);
    }
    return map;
  }, [snapshotRows]);

  const getSamplePrice = (sym: string): number => {
    const upper = sym.toUpperCase();
    if (liveSnapshotPriceMap.has(upper)) return liveSnapshotPriceMap.get(upper)!;
    if (upper === 'XAUTUSDT' && liveSnapshotPriceMap.has('GC=F')) return liveSnapshotPriceMap.get('GC=F')!;
    if (upper === 'CLUSDT' && liveSnapshotPriceMap.has('CL=F')) return liveSnapshotPriceMap.get('CL=F')!;
    if (upper === 'BTCUSDT' && liveSnapshotPriceMap.has('BTC-USD')) return liveSnapshotPriceMap.get('BTC-USD')!;
    if (upper === 'SOLUSDT' && liveSnapshotPriceMap.has('SOL-USD')) return liveSnapshotPriceMap.get('SOL-USD')!;
    return BROKER_ASSET_DEFAULTS[upper]?.price ?? 100;
  };

  const commitBrokers = (next: BrokerProfile[], toastMsg?: string) => {
    setBrokers(next);
    writeBrokerProfiles(next);
    setDirty(false);
    if (toastMsg) onToast?.(toastMsg);
  };

  const updateCurrentBroker = (patch: Partial<BrokerProfile>, autoPersist = false) => {
    const next = brokers.map((b) => (b.id === currentBroker.id ? { ...b, ...patch } : b));
    setBrokers(next);
    if (autoPersist) {
      writeBrokerProfiles(next);
      setDirty(false);
    } else {
      setDirty(true);
    }
  };

  const updateAssetRate = (sym: string, patch: Partial<BrokerAssetRate>) => {
    const existing = currentBroker.assetRates[sym];
    if (!existing) return;

    const merged: BrokerAssetRate = { ...existing, ...patch };

    // Keep numeric marginDivisor / pointsPerDollarAt001 synchronized whenever custom formulas evaluate cleanly
    if (patch.marginFormula !== undefined) {
      const mRes = evaluateBrokerFormula(patch.marginFormula, { price: 1000, qty: 0.01, change: 1 });
      if (mRes.ok && mRes.value > 0) {
        merged.marginDivisor = Number((10 / mRes.value).toFixed(6));
      }
    }
    if (patch.returnFormula !== undefined) {
      const rRes = evaluateBrokerFormula(patch.returnFormula, { price: 1000, qty: 0.01, change: 1 });
      if (rRes.ok && rRes.value > 0) {
        merged.pointsPerDollarAt001 = Number((1 / rRes.value).toFixed(6));
      }
    }

    updateCurrentBroker({
      assetRates: {
        ...currentBroker.assetRates,
        [sym]: merged,
      },
    });
  };

  const updateCategoryFormula = (
    cat: 'crypto' | 'metal' | 'crude',
    field: 'marginFormula' | 'returnFormula',
    formulaStr: string
  ) => {
    const existing = currentBroker.categoryDefaults[cat];
    const nextCat = { ...existing, [field]: formulaStr };

    if (field === 'marginFormula') {
      const res = evaluateBrokerFormula(formulaStr, { price: 1000, qty: 0.01, change: 1 });
      if (res.ok && res.value > 0) {
        nextCat.marginDivisor = Number((10 / res.value).toFixed(6));
      }
    } else {
      const res = evaluateBrokerFormula(formulaStr, { price: 1000, qty: 0.01, change: 1 });
      if (res.ok && res.value > 0) {
        nextCat.pointsPerDollarAt001 = Number((1 / res.value).toFixed(6));
      }
    }

    updateCurrentBroker({
      categoryDefaults: {
        ...currentBroker.categoryDefaults,
        [cat]: nextCat,
      },
    });
  };

  const handleSaveAll = () => {
    // Validate that all edited formulas compile cleanly before saving
    for (const r of Object.values(currentBroker.assetRates)) {
      const mFormula = r.marginFormula ?? defaultMarginFormula(r.marginDivisor);
      const rFormula = r.returnFormula ?? defaultReturnFormula(r.pointsPerDollarAt001);
      const mCheck = evaluateBrokerFormula(mFormula, { price: 1000, qty: 0.01, change: 1 });
      if (!mCheck.ok) {
        onToast?.(`Invalid margin formula for ${r.label}: ${mCheck.error}`);
        return;
      }
      const rCheck = evaluateBrokerFormula(rFormula, { price: 1000, qty: 0.01, change: 1 });
      if (!rCheck.ok) {
        onToast?.(`Invalid return formula for ${r.label}: ${rCheck.error}`);
        return;
      }
    }
    commitBrokers(brokers, `Saved custom margin & return rules for ${currentBroker.name}.`);
  };

  const handleSetActiveBroker = (id: string) => {
    if (dirty) {
      writeBrokerProfiles(brokers);
      setDirty(false);
    }
    setActiveBrokerId(id);
    writeActiveBrokerId(id);
    const target = brokers.find((b) => b.id === id);
    if (target) {
      onToast?.(`${target.name} is now your active broker across Scanner & Tools.`);
    }
  };

  const handleAddBroker = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newBrokerName.trim();
    if (!trimmed) return;
    const existingByName = brokers.find((b) => b.name.toLowerCase() === trimmed.toLowerCase());
    if (existingByName) {
      setSelectedBrokerId(existingByName.id);
      setNewBrokerName('');
      onToast?.(`Selected existing broker ${existingByName.name}.`);
      return;
    }

    const base = getDefaultBrokerById('dana');
    const id = `brk_${trimmed.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString(36).slice(-3)}`;
    const created: BrokerProfile = {
      ...base,
      id,
      name: trimmed.slice(0, 28),
      isBuiltin: false,
    };
    const next = [...brokers, created];
    commitBrokers(next, `Created broker profile "${created.name}".`);
    setSelectedBrokerId(id);
    setNewBrokerName('');
  };

  const handleDeleteCustomBroker = (id: string) => {
    const target = brokers.find((b) => b.id === id);
    if (!target || target.isBuiltin) return;
    const next = brokers.filter((b) => b.id !== id);
    const fallbackId = next[0]?.id || 'dana';
    if (selectedBrokerId === id) setSelectedBrokerId(fallbackId);
    if (activeBrokerId === id) {
      setActiveBrokerId(fallbackId);
      writeActiveBrokerId(fallbackId);
    }
    commitBrokers(next, `Deleted custom broker "${target.name}".`);
  };

  const handleResetBuiltin = () => {
    if (!currentBroker.isBuiltin) return;
    const def = getDefaultBrokerById(currentBroker.id);
    const next = brokers.map((b) => (b.id === currentBroker.id ? def : b));
    commitBrokers(next, `Reset ${def.name} to default asset formulas and charges.`);
  };

  const handleAddAssetRule = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newAssetSym.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) {
      onToast?.('Enter an asset ticker symbol (e.g. ETH, XAG, XAUTUSDT).');
      return;
    }
    const sym = cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`;
    const mCheck = evaluateBrokerFormula(newMarginFormula, { price: 1000, qty: 0.01, change: 1 });
    if (!mCheck.ok) {
      onToast?.(`Margin formula error: ${mCheck.error}`);
      return;
    }
    const rCheck = evaluateBrokerFormula(newReturnFormula, { price: 1000, qty: 0.01, change: 1 });
    if (!rCheck.ok) {
      onToast?.(`Return formula error: ${rCheck.error}`);
      return;
    }

    const meta = ASSETS.find((a) => a.s === sym);
    const inferredDiv = mCheck.value > 0 ? Number((10 / mCheck.value).toFixed(6)) : 1;
    const inferredPts = rCheck.value > 0 ? Number((1 / rCheck.value).toFixed(6)) : 1;

    const newRule: BrokerAssetRate = {
      symbol: sym,
      label: newAssetLabel.trim() || meta?.l || sym.replace(/USDT$/, ''),
      pointsPerDollarAt001: inferredPts,
      marginDivisor: inferredDiv,
      marginFormula: newMarginFormula.trim(),
      returnFormula: newReturnFormula.trim(),
    };

    const next = brokers.map((b) =>
      b.id === currentBroker.id
        ? { ...b, assetRates: { ...b.assetRates, [sym]: newRule } }
        : b
    );
    commitBrokers(next, `Added ${newRule.label} formula rule to ${currentBroker.name}.`);
    setNewAssetSym('');
    setNewAssetLabel('');
    setTestAssetSym(sym);
  };

  const handleDeleteAssetRule = (sym: string) => {
    const nextRates = { ...currentBroker.assetRates };
    delete nextRates[sym];
    const next = brokers.map((b) =>
      b.id === currentBroker.id ? { ...b, assetRates: nextRates } : b
    );
    commitBrokers(next, `Removed ${sym} custom rule from ${currentBroker.name}.`);
  };

  const handleSelectTestAsset = (sym: string) => {
    setTestAssetSym(sym);
    const p = getSamplePrice(sym);
    setTestPriceInput(String(Number(p.toFixed(2))));
    const defChg = BROKER_ASSET_DEFAULTS[sym]?.change ?? Math.max(1, Number((p * 0.01).toFixed(2)));
    setTestChangeInput(String(defChg));
  };

  const testPrice = Math.max(0.0001, Number(testPriceInput) || 100);
  const testChange = Number(testChangeInput) || 0;
  const testQty = Math.max(0.001, Number(testQtyInput) || 0.01);
  const testHoldDays = Math.max(0, Number(testHoldDaysInput) || 0);

  const testCategory = useMemo<'crypto' | 'metal' | 'crude'>(
    () => BROKER_ASSET_DEFAULTS[testAssetSym.toUpperCase()]?.category || inferBrokerAssetCategory(testAssetSym),
    [testAssetSym]
  );

  const comparisonRows = useMemo(() => {
    return brokers.map((b) => ({
      broker: b,
      sim: simulateBrokerTrade({
        broker: b,
        symbol: testAssetSym,
        category: testCategory,
        price: testPrice,
        priceChange: testChange,
        lotSize: testQty,
        holdDays: testHoldDays,
      }),
    }));
  }, [brokers, testAssetSym, testCategory, testPrice, testChange, testQty, testHoldDays]);

  const assetEntries = Object.values(currentBroker.assetRates);

  const ctrlClass =
    'px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500';

  return (
    <div className="space-y-4">
      {/* 1. Broker Selector, Charges & Risk Defaults */}
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Settings2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Broker Configuration &amp; Formula Engine
              </span>
              <span aria-hidden="true">·</span>
              <span>Synced with Breakout Scanner</span>
            </div>
            <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Custom Margin &amp; Return Formula Rules ({currentBroker.name})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form onSubmit={handleAddBroker} className="flex items-center gap-1.5">
              <input
                type="text"
                value={newBrokerName}
                onChange={(e) => setNewBrokerName(e.target.value)}
                placeholder="New broker (e.g. Exness)"
                aria-label="New broker name"
                className={`${ctrlClass} w-44`}
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Broker</span>
              </button>
            </form>

            <button
              type="button"
              onClick={handleSaveAll}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                dirty
                  ? 'bg-blue-600 hover:bg-blue-700 text-white'
                  : 'border border-blue-600/40 bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/40'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              <span>{dirty ? `Save ${currentBroker.name} Rules` : 'Rules Saved'}</span>
            </button>
          </div>
        </div>

        {/* Broker Tabs Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {brokers.map((b) => {
              const isSelected = b.id === currentBroker.id;
              const isActive = b.id === activeBrokerId;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedBrokerId(b.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-blue-500/40'
                  }`}
                >
                  <span>{b.name}</span>
                  {isActive && (
                    <span
                      className={`text-[10px] font-mono ${
                        isSelected ? 'text-blue-100' : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      · Active
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {currentBroker.id !== activeBrokerId && (
              <button
                type="button"
                onClick={() => handleSetActiveBroker(currentBroker.id)}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                Set {currentBroker.name} as Active Broker
              </button>
            )}
            {currentBroker.isBuiltin ? (
              <button
                type="button"
                onClick={handleResetBuiltin}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset {currentBroker.name} Defaults</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleDeleteCustomBroker(currentBroker.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete {currentBroker.name}</span>
              </button>
            )}
          </div>
        </div>

        {/* Broker Fee & Default Sizing Parameters */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono tabular-nums pt-1">
          <label className="space-y-1">
            <span className="block font-sans text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Default Lot (Qty)
            </span>
            <input
              type="number"
              step="0.005"
              min="0.001"
              value={currentBroker.defaultLotSize}
              onChange={(e) =>
                updateCurrentBroker({
                  defaultLotSize: Math.max(0.001, Number(e.target.value) || 0.01),
                })
              }
              className={`${ctrlClass} w-full font-semibold`}
            />
          </label>

          <label className="space-y-1">
            <span className="block font-sans text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Default SL Cap ($)
            </span>
            <input
              type="number"
              step="0.5"
              min="0.5"
              value={currentBroker.defaultSlCapUsd}
              onChange={(e) =>
                updateCurrentBroker({
                  defaultSlCapUsd: Math.max(0.5, Number(e.target.value) || 3),
                })
              }
              className={`${ctrlClass} w-full font-semibold`}
            />
          </label>

          <label className="space-y-1">
            <span className="block font-sans text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Flat Fee $ / 0.01 Lot
            </span>
            <input
              type="number"
              step="0.01"
              min="0"
              value={currentBroker.feePer001LotUsd}
              onChange={(e) =>
                updateCurrentBroker({
                  feePer001LotUsd: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className={`${ctrlClass} w-full font-semibold`}
            />
          </label>

          <label className="space-y-1">
            <span className="block font-sans text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Round-Turn Fee (%)
            </span>
            <input
              type="number"
              step="0.01"
              min="0"
              value={currentBroker.roundTurnPct}
              onChange={(e) =>
                updateCurrentBroker({
                  roundTurnPct: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className={`${ctrlClass} w-full font-semibold`}
            />
          </label>

          <label className="space-y-1">
            <span className="block font-sans text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Swap $ / Day (0.01 Lot)
            </span>
            <input
              type="number"
              step="0.01"
              min="0"
              value={currentBroker.swapDailyPer001Usd}
              onChange={(e) =>
                updateCurrentBroker({
                  swapDailyPer001Usd: Math.max(0, Number(e.target.value) || 0),
                })
              }
              className={`${ctrlClass} w-full font-semibold`}
            />
          </label>
        </div>
      </section>

      {/* 2. Per-Asset Formula Rules Table */}
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Asset Margin &amp; Return Formula Rules ({currentBroker.name})
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Variables supported: <span className="font-mono text-slate-700 dark:text-slate-200">price</span>,{' '}
              <span className="font-mono text-slate-700 dark:text-slate-200">qty</span>,{' '}
              <span className="font-mono text-slate-700 dark:text-slate-200">change</span>{' '}
              <span aria-hidden="true">·</span> Example MiniGold Margin:{' '}
              <span className="font-mono text-blue-600 dark:text-blue-400">price * qty / 25</span>{' '}
              <span aria-hidden="true">·</span> Return:{' '}
              <span className="font-mono text-emerald-600 dark:text-emerald-400">change * (qty / 0.01) / 5</span>
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {assetEntries.length} asset rules configured
          </span>
        </div>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-3">Asset Name / Ticker</th>
                <th className="py-2.5 px-3">Margin Formula (USD)</th>
                <th className="py-2.5 px-3">Return Formula (USD P&amp;L)</th>
                <th className="py-2.5 px-3 text-right">Live Preview (@ 0.01 Lot)</th>
                <th className="py-2.5 px-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {assetEntries.map((r) => {
                const marginStr = r.marginFormula ?? defaultMarginFormula(r.marginDivisor);
                const returnStr = r.returnFormula ?? defaultReturnFormula(r.pointsPerDollarAt001);
                const samplePx = getSamplePrice(r.symbol);
                const sampleChg = BROKER_ASSET_DEFAULTS[r.symbol]?.change ?? 1;

                const marginEval = evaluateBrokerFormula(marginStr, {
                  price: samplePx,
                  qty: 0.01,
                  change: sampleChg,
                });
                const returnEval = evaluateBrokerFormula(returnStr, {
                  price: samplePx,
                  qty: 0.01,
                  change: sampleChg,
                });

                return (
                  <tr key={r.symbol} className="hover:bg-slate-50/50 dark:hover:bg-slate-900/40 align-top">
                    <td className="py-2.5 px-3">
                      <input
                        type="text"
                        value={r.label}
                        onChange={(e) => updateAssetRate(r.symbol, { label: e.target.value })}
                        aria-label={`${r.symbol} label`}
                        className={`${ctrlClass} w-40 font-semibold mb-1`}
                      />
                      <div className="font-mono text-[10px] text-slate-400">
                        {r.symbol}
                      </div>
                    </td>

                    <td className="py-2.5 px-3">
                      <input
                        type="text"
                        value={marginStr}
                        onChange={(e) => updateAssetRate(r.symbol, { marginFormula: e.target.value })}
                        placeholder="price * qty / 25"
                        aria-label={`${r.symbol} margin formula`}
                        className={`${ctrlClass} w-full min-w-[200px] font-mono ${
                          !marginEval.ok ? 'border-rose-500 focus:border-rose-500' : ''
                        }`}
                      />
                      {marginEval.ok ? (
                        <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Margin = ${marginEval.value.toFixed(2)} @ Px{' '}
                          {samplePx >= 100
                            ? samplePx.toLocaleString('en-US', { maximumFractionDigits: 2 })
                            : samplePx.toFixed(2)}
                        </div>
                      ) : (
                        <div className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                          {marginEval.error}
                        </div>
                      )}
                    </td>

                    <td className="py-2.5 px-3">
                      <input
                        type="text"
                        value={returnStr}
                        onChange={(e) => updateAssetRate(r.symbol, { returnFormula: e.target.value })}
                        placeholder="change * (qty / 0.01) / 5"
                        aria-label={`${r.symbol} return formula`}
                        className={`${ctrlClass} w-full min-w-[220px] font-mono ${
                          !returnEval.ok ? 'border-rose-500 focus:border-rose-500' : ''
                        }`}
                      />
                      {returnEval.ok ? (
                        <div className="mt-1 font-mono text-[11px] text-emerald-600 dark:text-emerald-400 tabular-nums">
                          +${sampleChg} move → +${returnEval.value.toFixed(2)} return
                        </div>
                      ) : (
                        <div className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                          {returnEval.error}
                        </div>
                      )}
                    </td>

                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        Mgn {marginEval.ok ? `$${marginEval.value.toFixed(2)}` : '—'}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {returnEval.ok
                          ? `$${(returnEval.value / Math.max(1e-9, sampleChg)).toFixed(3)} / pt`
                          : 'Formula err'}
                      </div>
                    </td>

                    <td className="py-2.5 px-2 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteAssetRule(r.symbol)}
                        title={`Remove ${r.symbol} rule`}
                        className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Add Custom Asset Formula Rule */}
        <form
          onSubmit={handleAddAssetRule}
          className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Add Asset Formula Rule
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {FORMULA_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setNewMarginFormula(p.marginFormula);
                    setNewReturnFormula(p.returnFormula);
                  }}
                  className="px-2 py-1 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:border-blue-500/50 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap"
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
            <label className="sm:col-span-2 space-y-1">
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">Ticker Symbol</span>
              <input
                type="text"
                value={newAssetSym}
                onChange={(e) => setNewAssetSym(e.target.value)}
                placeholder="e.g. XAG or ETH"
                className={`${ctrlClass} w-full font-mono uppercase`}
              />
            </label>
            <label className="sm:col-span-2 space-y-1">
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">Display Name</span>
              <input
                type="text"
                value={newAssetLabel}
                onChange={(e) => setNewAssetLabel(e.target.value)}
                placeholder="e.g. Silver / Mini"
                className={`${ctrlClass} w-full`}
              />
            </label>
            <label className="sm:col-span-3 space-y-1">
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">Margin Formula</span>
              <input
                type="text"
                value={newMarginFormula}
                onChange={(e) => setNewMarginFormula(e.target.value)}
                placeholder="price * qty / 25"
                className={`${ctrlClass} w-full font-mono`}
              />
            </label>
            <label className="sm:col-span-3 space-y-1">
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">Return Formula</span>
              <input
                type="text"
                value={newReturnFormula}
                onChange={(e) => setNewReturnFormula(e.target.value)}
                placeholder="change * (qty / 0.01) / 5"
                className={`${ctrlClass} w-full font-mono`}
              />
            </label>
            <div className="sm:col-span-2">
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Asset Rule</span>
              </button>
            </div>
          </div>
        </form>

        {/* Category Fallback Formula Rules */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Fallback Category Formulas (Unlisted Symbols)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            {(['metal', 'crypto', 'crude'] as const).map((cat) => {
              const catData = currentBroker.categoryDefaults[cat];
              const mStr = catData.marginFormula ?? defaultMarginFormula(catData.marginDivisor);
              const rStr = catData.returnFormula ?? defaultReturnFormula(catData.pointsPerDollarAt001);
              return (
                <div
                  key={cat}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-3 space-y-2"
                >
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    {cat === 'metal'
                      ? 'Other Metals'
                      : cat === 'crypto'
                        ? 'Other Crypto'
                        : 'Other Crude & Energy'}
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">Margin Formula</span>
                    <input
                      type="text"
                      value={mStr}
                      onChange={(e) => updateCategoryFormula(cat, 'marginFormula', e.target.value)}
                      className={`${ctrlClass} w-full font-mono`}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">Return Formula</span>
                    <input
                      type="text"
                      value={rStr}
                      onChange={(e) => updateCategoryFormula(cat, 'returnFormula', e.target.value)}
                      className={`${ctrlClass} w-full font-mono`}
                    />
                  </label>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. Live Formula Simulator & Cross-Broker Comparison */}
      <section className="td-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Live Margin &amp; Return Comparison Across Brokers
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Test your formulas for any asset side-by-side across Dana, Shark, and custom brokers.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleSelectTestAsset(testAssetSym)}
            className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
          >
            Sync Sample / Live Price
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono tabular-nums text-xs">
          <label className="space-y-1">
            <span className="block font-sans text-[11px] text-slate-500 dark:text-slate-400">Asset</span>
            <select
              value={testAssetSym}
              onChange={(e) => handleSelectTestAsset(e.target.value)}
              className={`${ctrlClass} w-full font-semibold`}
            >
              {Object.values(currentBroker.assetRates).map((a) => (
                <option key={a.symbol} value={a.symbol}>
                  {a.label} ({a.symbol})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="block font-sans text-[11px] text-slate-500 dark:text-slate-400">
              Price (price)
            </span>
            <input
              type="number"
              step="any"
              min="0.0001"
              value={testPriceInput}
              onChange={(e) => setTestPriceInput(e.target.value)}
              className={`${ctrlClass} w-full font-semibold`}
            />
          </label>

          <label className="space-y-1">
            <span className="block font-sans text-[11px] text-slate-500 dark:text-slate-400">
              Price Move (change)
            </span>
            <input
              type="number"
              step="any"
              value={testChangeInput}
              onChange={(e) => setTestChangeInput(e.target.value)}
              className={`${ctrlClass} w-full font-semibold`}
            />
          </label>

          <label className="space-y-1">
            <span className="block font-sans text-[11px] text-slate-500 dark:text-slate-400">
              Lot Size (qty)
            </span>
            <input
              type="number"
              step="0.005"
              min="0.001"
              value={testQtyInput}
              onChange={(e) => setTestQtyInput(e.target.value)}
              className={`${ctrlClass} w-full font-semibold`}
            />
          </label>

          <label className="space-y-1">
            <span className="block font-sans text-[11px] text-slate-500 dark:text-slate-400">
              Hold Days (Swap)
            </span>
            <input
              type="number"
              step="1"
              min="0"
              value={testHoldDaysInput}
              onChange={(e) => setTestHoldDaysInput(e.target.value)}
              className={`${ctrlClass} w-full font-semibold`}
            />
          </label>
        </div>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-2 px-3">Broker</th>
                <th className="py-2 px-3">Margin Formula</th>
                <th className="py-2 px-3 text-right">Margin Blocked</th>
                <th className="py-2 px-3">Return Formula</th>
                <th className="py-2 px-3 text-right">Gross Return</th>
                <th className="py-2 px-3 text-right">Fees + Swap</th>
                <th className="py-2 px-3 text-right">Net P&amp;L</th>
                <th className="py-2 px-3 text-right">ROE (%)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
              {comparisonRows.map(({ broker, sim }) => {
                const isActive = broker.id === activeBrokerId;
                const totalFee = sim.estChargesUsd + sim.swapUsd;
                return (
                  <tr
                    key={broker.id}
                    className={
                      broker.id === currentBroker.id
                        ? 'bg-blue-50/50 dark:bg-blue-950/25'
                        : 'hover:bg-slate-50/60 dark:hover:bg-slate-900/40'
                    }
                  >
                    <td className="py-2 px-3 font-sans font-semibold text-slate-900 dark:text-slate-100">
                      {broker.name}
                      {isActive && (
                        <span className="ml-1.5 font-mono text-[10px] font-normal text-emerald-600 dark:text-emerald-400">
                          · Active
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-[11px] text-slate-600 dark:text-slate-300">
                      {sim.marginFormula}
                    </td>
                    <td className="py-2 px-3 text-right font-semibold text-slate-900 dark:text-slate-100">
                      ${sim.marginBlockedUsd.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-[11px] text-slate-600 dark:text-slate-300">
                      {sim.returnFormula}
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-semibold ${
                        sim.grossReturnUsd >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {sim.grossReturnUsd >= 0 ? '+' : ''}${sim.grossReturnUsd.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-500 dark:text-slate-400">
                      -${totalFee.toFixed(2)}
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-bold ${
                        sim.netReturnUsd >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {sim.netReturnUsd >= 0 ? '+' : ''}${sim.netReturnUsd.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-200">
                      {sim.roePct >= 0 ? '+' : ''}{sim.roePct.toFixed(1)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
