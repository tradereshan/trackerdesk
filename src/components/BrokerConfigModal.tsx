import React, { useEffect, useState } from 'react';
import { Check, Plus, RotateCcw, Settings2, Trash2, X } from 'lucide-react';
import { Asset, BrokerAssetRate, BrokerProfile, BreakoutSetup } from '../types';
import {
  BROKER_ASSET_DEFAULTS,
  cloneBrokerProfile,
  defaultMarginFormula,
  defaultReturnFormula,
  getDefaultBrokerById,
} from '../utils/brokerConfig';

interface BrokerConfigModalProps {
  open: boolean;
  onClose: () => void;
  brokers: BrokerProfile[];
  activeBrokerId: string;
  onSelectActiveBroker: (id: string) => void;
  onSaveBrokers: (next: BrokerProfile[]) => void;
  allAssets: Asset[];
  sizedSetups: BreakoutSetup[];
  onToast?: (msg: string) => void;
}

export const BrokerConfigModal: React.FC<BrokerConfigModalProps> = ({
  open,
  onClose,
  brokers,
  activeBrokerId,
  onSelectActiveBroker,
  onSaveBrokers,
  allAssets,
  sizedSetups,
  onToast,
}) => {
  const [editingId, setEditingId] = useState<string>(activeBrokerId);
  const [drafts, setDrafts] = useState<BrokerProfile[]>(brokers);
  const [newBrokerName, setNewBrokerName] = useState('');
  const [newRateSym, setNewRateSym] = useState('');
  const [newRatePts, setNewRatePts] = useState('100');
  const [newRateDiv, setNewRateDiv] = useState('100');

  useEffect(() => {
    if (!open) return;
    setDrafts(brokers.map(cloneBrokerProfile));
    setEditingId(activeBrokerId);
  }, [open, brokers, activeBrokerId]);

  if (!open) return null;

  const current = drafts.find((b) => b.id === editingId) || drafts[0];

  const livePriceFor = (sym: string) => {
    const found = sizedSetups.find((s) => s.symbol === sym);
    return found?.currentPrice || BROKER_ASSET_DEFAULTS[sym]?.price || 100;
  };

  const patchBroker = (patch: Partial<BrokerProfile>) => {
    setDrafts((prev) => prev.map((b) => (b.id === current.id ? { ...b, ...patch } : b)));
  };

  const patchAssetRate = (sym: string, patch: Partial<BrokerAssetRate>) => {
    setDrafts((prev) =>
      prev.map((b) => {
        if (b.id !== current.id) return b;
        const existing = b.assetRates[sym];
        if (!existing) return b;
        return {
          ...b,
          assetRates: {
            ...b.assetRates,
            [sym]: { ...existing, ...patch },
          },
        };
      })
    );
  };

  const patchCategoryDefault = (
    cat: 'crypto' | 'metal' | 'crude',
    field: 'pointsPerDollarAt001' | 'marginDivisor',
    val: number
  ) => {
    setDrafts((prev) =>
      prev.map((b) => {
        if (b.id !== current.id) return b;
        return {
          ...b,
          categoryDefaults: {
            ...b.categoryDefaults,
            [cat]: {
              ...b.categoryDefaults[cat],
              [field]: val > 0 ? val : b.categoryDefaults[cat][field],
              ...(field === 'marginDivisor' && val > 0
                ? { marginFormula: defaultMarginFormula(val) }
                : {}),
              ...(field === 'pointsPerDollarAt001' && val > 0
                ? { returnFormula: defaultReturnFormula(val) }
                : {}),
            },
          },
        };
      })
    );
  };

  const handleAddTickerOverride = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newRateSym.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) return;
    const sym = cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`;
    const pts = Number(newRatePts);
    const div = Number(newRateDiv);
    if (!Number.isFinite(pts) || pts <= 0 || !Number.isFinite(div) || div <= 0) {
      onToast?.('Enter valid positive numbers for return move and margin divisor.');
      return;
    }
    const meta = allAssets.find((a) => a.s === sym);
    patchBroker({
      assetRates: {
        ...current.assetRates,
        [sym]: {
          symbol: sym,
          label: meta?.l || sym.replace(/USDT$/, ''),
          pointsPerDollarAt001: pts,
          marginDivisor: div,
          marginFormula: defaultMarginFormula(div),
          returnFormula: defaultReturnFormula(pts),
        },
      },
    });
    setNewRateSym('');
  };

  const handleDeleteAssetRate = (sym: string) => {
    const nextRates = { ...current.assetRates };
    delete nextRates[sym];
    patchBroker({ assetRates: nextRates });
  };

  const handleAddCustomBroker = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newBrokerName.trim();
    if (!trimmed) return;
    const id = `brk_${trimmed.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString(36).slice(-3)}`;
    const base = getDefaultBrokerById('dana');
    const created: BrokerProfile = {
      ...base,
      id,
      name: trimmed.slice(0, 28),
      isBuiltin: false,
    };
    setDrafts((prev) => [...prev, created]);
    setEditingId(id);
    setNewBrokerName('');
  };

  const handleResetBuiltin = () => {
    if (!current.isBuiltin) return;
    const def = getDefaultBrokerById(current.id);
    setDrafts((prev) => prev.map((b) => (b.id === current.id ? def : b)));
    onToast?.(`Reset ${def.name} defaults.`);
  };

  const handleSaveAndApply = () => {
    onSaveBrokers(drafts);
    onSelectActiveBroker(current.id);
    onToast?.(`Saved broker rates & switched active broker to ${current.name}.`);
    onClose();
  };

  const ctrlClass =
    'px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500';

  const rateEntries = Object.values(current.assetRates);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="broker-config-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Settings2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 id="broker-config-modal-title" className="text-sm font-bold tracking-tight">
                Broker Rates, Margin &amp; Charges Configuration
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Configure contract multipliers, margin divisors (Price × Qty / Div), and fees for Dana, Shark, or custom brokers
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close broker configuration"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 text-xs">
          {/* Broker Tabs + Add New Broker */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1.5">
              {drafts.map((b) => {
                const isEditing = b.id === current.id;
                const isActive = b.id === activeBrokerId;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setEditingId(b.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                      isEditing
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-blue-500/40'
                    }`}
                  >
                    <span>{b.name}</span>
                    {isActive && (
                      <span
                        className={`text-[10px] font-mono ${
                          isEditing ? 'text-blue-100' : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        · Active
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleAddCustomBroker} className="flex items-center gap-1.5">
              <input
                type="text"
                value={newBrokerName}
                onChange={(e) => setNewBrokerName(e.target.value)}
                placeholder="New broker name…"
                className={`${ctrlClass} w-36`}
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Broker</span>
              </button>
            </form>
          </div>

          {/* Default Lot, SL Cap & Charges for Selected Broker */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {current.name} · Default Sizing &amp; Charges
              </h3>
              {current.isBuiltin && (
                <button
                  type="button"
                  onClick={handleResetBuiltin}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset {current.name} defaults</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono tabular-nums">
              <label className="space-y-1">
                <span className="block font-sans text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Default Lot Size
                </span>
                <input
                  type="number"
                  step="0.005"
                  min="0.001"
                  value={current.defaultLotSize}
                  onChange={(e) =>
                    patchBroker({ defaultLotSize: Math.max(0.001, Number(e.target.value) || 0.01) })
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
                  value={current.defaultSlCapUsd}
                  onChange={(e) =>
                    patchBroker({ defaultSlCapUsd: Math.max(0.5, Number(e.target.value) || 3) })
                  }
                  className={`${ctrlClass} w-full font-semibold`}
                />
              </label>

              <label className="space-y-1">
                <span className="block font-sans text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Fee $ / 0.01 Lot (RT)
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={current.feePer001LotUsd}
                  onChange={(e) =>
                    patchBroker({ feePer001LotUsd: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className={`${ctrlClass} w-full font-semibold`}
                />
              </label>

              <label className="space-y-1">
                <span className="block font-sans text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Spread / Comm (%)
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={current.roundTurnPct}
                  onChange={(e) =>
                    patchBroker({ roundTurnPct: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className={`${ctrlClass} w-full font-semibold`}
                />
              </label>

              <label className="space-y-1">
                <span className="block font-sans text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Swap $/Day (0.01 Lot)
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={current.swapDailyPer001Usd}
                  onChange={(e) =>
                    patchBroker({ swapDailyPer001Usd: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className={`${ctrlClass} w-full font-semibold`}
                />
              </label>
            </div>
          </div>

          {/* Per-Symbol Contract Rates & Margin Divisors */}
          <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Asset Rates &amp; Margin Rules (Scaled for 0.01 Lot)
              </h3>
              <span className="text-[11px] font-mono text-slate-400">
                Margin = Price × Qty / Divisor
              </span>
            </div>

            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-2 px-3">Asset</th>
                    <th className="py-2 px-3">Price Move for $1 Return (@0.01 lot)</th>
                    <th className="py-2 px-3">Margin Divisor (Price × Qty / Div)</th>
                    <th className="py-2 px-3 text-right">Preview (@ 0.01 Lot)</th>
                    <th className="py-2 px-2 text-right"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                  {rateEntries.map((r) => {
                    const px = livePriceFor(r.symbol);
                    const dpp001 = 1 / Math.max(1e-6, r.pointsPerDollarAt001);
                    const margin001 = (px * 0.01) / Math.max(1e-6, r.marginDivisor);
                    return (
                      <tr key={r.symbol} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40">
                        <td className="py-2 px-3">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{r.label}</div>
                          <div className="text-[10px] text-slate-400">{r.symbol}</div>
                        </td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              step="any"
                              min="0.001"
                              value={r.pointsPerDollarAt001}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val) && val > 0) {
                                  patchAssetRate(r.symbol, {
                                    pointsPerDollarAt001: val,
                                    returnFormula: defaultReturnFormula(val),
                                  });
                                }
                              }}
                              className={`${ctrlClass} w-24 font-semibold`}
                            />
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              pts = $1 ({`$${dpp001.toFixed(dpp001 >= 1 ? 2 : 3)}/pt`})
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              step="any"
                              min="0.01"
                              value={r.marginDivisor}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val) && val > 0) {
                                  patchAssetRate(r.symbol, {
                                    marginDivisor: val,
                                    marginFormula: defaultMarginFormula(val),
                                  });
                                }
                              }}
                              className={`${ctrlClass} w-24 font-semibold`}
                            />
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              ÷ {r.marginDivisor}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right">
                          <div className="text-slate-900 dark:text-slate-100 font-semibold">
                            Margin ${margin001.toFixed(2)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            @ Px {px >= 100 ? px.toLocaleString('en-US', { maximumFractionDigits: 2 }) : px.toFixed(2)}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteAssetRate(r.symbol)}
                            title={`Remove ${r.symbol} override`}
                            className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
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

            {/* Add Symbol Rate Override */}
            <form onSubmit={handleAddTickerOverride} className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="text"
                value={newRateSym}
                onChange={(e) => setNewRateSym(e.target.value)}
                placeholder="Add ticker (e.g. ETH)"
                className={`${ctrlClass} w-36 font-mono uppercase`}
              />
              <input
                type="number"
                step="any"
                min="0.001"
                value={newRatePts}
                onChange={(e) => setNewRatePts(e.target.value)}
                placeholder="Pts/$1"
                title="Price move needed for $1 return at 0.01 lot"
                className={`${ctrlClass} w-24 font-mono`}
              />
              <input
                type="number"
                step="any"
                min="0.01"
                value={newRateDiv}
                onChange={(e) => setNewRateDiv(e.target.value)}
                placeholder="Margin Div"
                title="Divisor in Price * Qty / Divisor"
                className={`${ctrlClass} w-24 font-mono`}
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Asset Rate</span>
              </button>
            </form>
          </div>

          {/* Fallback Category Rates */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Fallback Defaults for Other Symbols
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono tabular-nums">
              {(['crypto', 'metal', 'crude'] as const).map((cat) => (
                <div
                  key={cat}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 space-y-2 bg-slate-50/50 dark:bg-slate-900/40"
                >
                  <div className="font-sans text-[11px] font-semibold uppercase text-slate-700 dark:text-slate-200">
                    {cat === 'crypto' ? 'Other Crypto' : cat === 'metal' ? 'Other Metals' : 'Other Energy'}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="block font-sans text-[10px] text-slate-400">Move / $1</span>
                      <input
                        type="number"
                        step="any"
                        min="0.001"
                        value={current.categoryDefaults[cat].pointsPerDollarAt001}
                        onChange={(e) =>
                          patchCategoryDefault(cat, 'pointsPerDollarAt001', Number(e.target.value))
                        }
                        className={`${ctrlClass} w-full`}
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="block font-sans text-[10px] text-slate-400">Margin Div</span>
                      <input
                        type="number"
                        step="any"
                        min="0.01"
                        value={current.categoryDefaults[cat].marginDivisor}
                        onChange={(e) =>
                          patchCategoryDefault(cat, 'marginDivisor', Number(e.target.value))
                        }
                        className={`${ctrlClass} w-full`}
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/70 dark:bg-slate-900/40">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSaveAndApply}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Save &amp; Use {current.name}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
