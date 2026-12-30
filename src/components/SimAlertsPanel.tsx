import React, { useEffect, useState } from 'react';
import { Bell, BellRing, Plus, RotateCcw, Trash2, Volume2 } from 'lucide-react';
import { AlertConditionKind, SimPriceAlert, SymbolSource } from '../types';
import { playPriceAlertChime } from '../utils/simAnalytics';
import { istStamp } from '../utils/format';

interface SimAlertsPanelProps {
  alerts: SimPriceAlert[];
  defaultSymbol: string;
  defaultSource: SymbolSource;
  livePrice: number | null;
  onAddAlert: (input: {
    symbol: string;
    source: SymbolSource;
    targetPrice: number;
    direction: 'ABOVE' | 'BELOW';
    conditionKind?: AlertConditionKind;
    tf?: string;
    threshold?: number;
    label?: string;
    sound: boolean;
  }) => Promise<void>;
  onToggleAlert: (id: string, active?: boolean) => Promise<void>;
  onDeleteAlert: (id: string) => Promise<void>;
  onToast?: (msg: string) => void;
}

const CONDITION_META: Record<
  AlertConditionKind,
  {
    label: string;
    defaultThreshold?: number;
    thresholdLabel?: string;
    dir: 'ABOVE' | 'BELOW';
  }
> = {
  PRICE: { label: 'Price Cross (Target)', dir: 'ABOVE' },
  RSI_ABOVE: { label: 'RSI Overbought (≥)', defaultThreshold: 70, thresholdLabel: 'RSI ≥', dir: 'ABOVE' },
  RSI_BELOW: { label: 'RSI Oversold (≤)', defaultThreshold: 30, thresholdLabel: 'RSI ≤', dir: 'BELOW' },
  EMA_GOLDEN: { label: 'EMA 20 / 50 Golden Cross', dir: 'ABOVE' },
  EMA_DEATH: { label: 'EMA 20 / 50 Death Cross', dir: 'BELOW' },
  SUPERTREND_BULL: { label: 'Supertrend Flip Bullish', dir: 'ABOVE' },
  SUPERTREND_BEAR: { label: 'Supertrend Flip Bearish', dir: 'BELOW' },
  VOL_SPIKE: { label: 'Volume Spike Multiple', defaultThreshold: 2.5, thresholdLabel: 'Vol ×', dir: 'ABOVE' },
  BREAKOUT_CONFIRMED_LONG: { label: 'Confirmed Breakout LONG (Close + RVOL)', defaultThreshold: 1.25, thresholdLabel: 'Min RVOL', dir: 'ABOVE' },
  BREAKOUT_CONFIRMED_SHORT: { label: 'Confirmed Breakdown SHORT (Close + RVOL)', defaultThreshold: 1.25, thresholdLabel: 'Min RVOL', dir: 'BELOW' },
  RETEST_BOUNCE_LONG: { label: 'Break & Retest Bounce LONG', dir: 'ABOVE' },
  RETEST_BOUNCE_SHORT: { label: 'Break & Retest Reject SHORT', dir: 'BELOW' },
  LIQUIDITY_SWEEP_LONG: { label: 'Liquidity Sweep Trap (Bull Reclaim)', dir: 'ABOVE' },
  LIQUIDITY_SWEEP_SHORT: { label: 'Liquidity Sweep Trap (Bear Reject)', dir: 'BELOW' },
  DECISION_LONG: { label: 'Decision Gate LONG (Take % ≥)', defaultThreshold: 60, thresholdLabel: 'Take % ≥', dir: 'ABOVE' },
  DECISION_SHORT: { label: 'Decision Gate SHORT (Take % ≥)', defaultThreshold: 60, thresholdLabel: 'Take % ≥', dir: 'BELOW' },
  EARLY_BREAKOUT_LONG: { label: 'Early Breakout Ignition LONG (Pre-Break ≥)', defaultThreshold: 66, thresholdLabel: 'Score ≥', dir: 'ABOVE' },
  EARLY_BREAKDOWN_SHORT: { label: 'Early Breakdown Ignition SHORT (Pre-Break ≥)', defaultThreshold: 66, thresholdLabel: 'Score ≥', dir: 'BELOW' },
};

export function formatAlertSummary(al: SimPriceAlert): string {
  const kind = al.conditionKind || 'PRICE';
  const tf = al.tf || '1h';
  if (kind === 'PRICE') {
    return `${al.direction === 'ABOVE' ? '≥' : '≤'} ${al.targetPrice}`;
  }
  if (kind === 'RSI_ABOVE') return `RSI(14) ≥ ${al.threshold ?? 70} · ${tf}`;
  if (kind === 'RSI_BELOW') return `RSI(14) ≤ ${al.threshold ?? 30} · ${tf}`;
  if (kind === 'EMA_GOLDEN') return `EMA 20>50 Cross · ${tf}`;
  if (kind === 'EMA_DEATH') return `EMA 20<50 Cross · ${tf}`;
  if (kind === 'SUPERTREND_BULL') return `Supertrend Bull · ${tf}`;
  if (kind === 'SUPERTREND_BEAR') return `Supertrend Bear · ${tf}`;
  if (kind === 'BREAKOUT_CONFIRMED_LONG') return `Breakout LONG · RVOL≥${al.threshold ?? 1.25}x · ${tf}`;
  if (kind === 'BREAKOUT_CONFIRMED_SHORT') return `Breakdown SHORT · RVOL≥${al.threshold ?? 1.25}x · ${tf}`;
  if (kind === 'RETEST_BOUNCE_LONG') return `Retest Bounce LONG · ${tf}`;
  if (kind === 'RETEST_BOUNCE_SHORT') return `Retest Reject SHORT · ${tf}`;
  if (kind === 'LIQUIDITY_SWEEP_LONG') return `Sweep Reclaim LONG · ${tf}`;
  if (kind === 'LIQUIDITY_SWEEP_SHORT') return `Sweep Reject SHORT · ${tf}`;
  if (kind === 'DECISION_LONG') return `Decision LONG ≥${al.threshold ?? 60}% · ${tf}`;
  if (kind === 'DECISION_SHORT') return `Decision SHORT ≥${al.threshold ?? 60}% · ${tf}`;
  if (kind === 'EARLY_BREAKOUT_LONG') return `Early Breakout LONG ≥${al.threshold ?? 66} · ${tf}`;
  if (kind === 'EARLY_BREAKDOWN_SHORT') return `Early Breakdown SHORT ≥${al.threshold ?? 66} · ${tf}`;
  return `Vol ≥ ${al.threshold ?? 2.5}× 20-avg · ${tf}`;
}

export const SimAlertsPanel: React.FC<SimAlertsPanelProps> = ({
  alerts,
  defaultSymbol,
  defaultSource,
  livePrice,
  onAddAlert,
  onToggleAlert,
  onDeleteAlert,
  onToast,
}) => {
  const [symbol, setSymbol] = useState(defaultSymbol);
  const [source, setSource] = useState<SymbolSource>(defaultSource);
  const [conditionKind, setConditionKind] = useState<AlertConditionKind>('PRICE');
  const [direction, setDirection] = useState<'ABOVE' | 'BELOW'>('ABOVE');
  const [targetPrice, setTargetPrice] = useState('');
  const [tf, setTf] = useState<'5m' | '15m' | '1h' | '4h'>('1h');
  const [threshold, setThreshold] = useState('70');
  const [label, setLabel] = useState('');
  const [sound, setSound] = useState(true);

  useEffect(() => {
    setSymbol(defaultSymbol);
    setSource(defaultSource);
  }, [defaultSymbol, defaultSource]);

  useEffect(() => {
    if (!targetPrice && livePrice && livePrice > 0) {
      const dec = livePrice >= 100 ? 2 : livePrice >= 1 ? 4 : 6;
      setTargetPrice((livePrice * 1.02).toFixed(dec));
    }
  }, [livePrice, targetPrice]);

  const handleKindChange = (nextKind: AlertConditionKind) => {
    setConditionKind(nextKind);
    const meta = CONDITION_META[nextKind];
    setDirection(meta.dir);
    if (meta.defaultThreshold != null) {
      setThreshold(String(meta.defaultThreshold));
    }
  };

  const applyPctPreset = (pct: number) => {
    if (!livePrice || livePrice <= 0) return;
    const target = livePrice * (1 + pct);
    const dec = target >= 100 ? 2 : target >= 1 ? 4 : 6;
    setConditionKind('PRICE');
    setDirection(pct >= 0 ? 'ABOVE' : 'BELOW');
    setTargetPrice(target.toFixed(dec));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSym = symbol.trim().toUpperCase();
    if (!cleanSym) {
      onToast?.('Enter a valid ticker symbol.');
      return;
    }

    if (conditionKind === 'PRICE') {
      const p = Number(targetPrice);
      if (!Number.isFinite(p) || p <= 0) {
        onToast?.('Enter a valid positive price target.');
        return;
      }
      await onAddAlert({
        symbol: cleanSym,
        source,
        targetPrice: p,
        direction,
        conditionKind: 'PRICE',
        label: label.trim() || undefined,
        sound,
      });
      setLabel('');
      onToast?.(`Price alert set: ${cleanSym} ${direction === 'ABOVE' ? '≥' : '≤'} ${p}`);
      return;
    }

    const meta = CONDITION_META[conditionKind];
    const thVal = meta.defaultThreshold != null ? Number(threshold) : undefined;
    if (meta.defaultThreshold != null && (!Number.isFinite(thVal) || (thVal ?? 0) <= 0)) {
      onToast?.('Enter a valid positive indicator threshold.');
      return;
    }

    await onAddAlert({
      symbol: cleanSym,
      source,
      targetPrice: 0,
      direction: meta.dir,
      conditionKind,
      tf,
      threshold: thVal,
      label: label.trim() || undefined,
      sound,
    });
    setLabel('');
    onToast?.(`Indicator alert armed: ${cleanSym} · ${meta.label} (${tf})`);
  };

  const needsThreshold = CONDITION_META[conditionKind].defaultThreshold != null;

  return (
    <section className="td-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BellRing className="w-4 h-4 text-amber-500" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Live Price &amp; Technical Signal Alerts
          </h2>
          <span className="font-mono text-[11px] text-slate-400">
            {alerts.filter((a) => a.active).length} active
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            playPriceAlertChime(true);
            onToast?.('Audio alert chime previewed.');
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Volume2 className="w-3.5 h-3.5" />
          <span>Test Sound</span>
        </button>
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end text-xs">
        <div className="sm:col-span-2">
          <label className="block text-[11px] text-slate-500 mb-1">Symbol</label>
          <input
            type="text"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value.toUpperCase())}
            className="w-full px-2 py-1.5 font-mono font-semibold rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-[11px] text-slate-500 mb-1">Feed</label>
          <select
            value={source}
            onChange={(e) => setSource(e.target.value as SymbolSource)}
            className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
          >
            <option value="bn">Binance</option>
            <option value="nse">NSE</option>
            <option value="yf">Yahoo</option>
          </select>
        </div>

        <div className="sm:col-span-3">
          <label className="block text-[11px] text-slate-500 mb-1">Condition Rule</label>
          <select
            value={conditionKind}
            onChange={(e) => handleKindChange(e.target.value as AlertConditionKind)}
            className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
          >
            {(Object.keys(CONDITION_META) as AlertConditionKind[]).map((k) => (
              <option key={k} value={k}>
                {CONDITION_META[k].label}
              </option>
            ))}
          </select>
        </div>

        {conditionKind === 'PRICE' ? (
          <>
            <div className="sm:col-span-1">
              <label className="block text-[11px] text-slate-500 mb-1">Dir</label>
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as 'ABOVE' | 'BELOW')}
                className="w-full px-1.5 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              >
                <option value="ABOVE">≥</option>
                <option value="BELOW">≤</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] text-slate-500 mb-1">Target Price</label>
              <input
                type="number"
                step="any"
                min="0"
                required
                value={targetPrice}
                onChange={(e) => setTargetPrice(e.target.value)}
                className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              />
            </div>
          </>
        ) : (
          <>
            <div className={needsThreshold ? 'sm:col-span-1' : 'sm:col-span-3'}>
              <label className="block text-[11px] text-slate-500 mb-1">Timeframe</label>
              <select
                value={tf}
                onChange={(e) => setTf(e.target.value as '5m' | '15m' | '1h' | '4h')}
                className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              >
                <option value="5m">5m</option>
                <option value="15m">15m</option>
                <option value="1h">1h</option>
                <option value="4h">4h</option>
              </select>
            </div>
            {needsThreshold && (
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">
                  {CONDITION_META[conditionKind].thresholdLabel}
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.1"
                  required
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value)}
                  className="w-full px-2 py-1.5 font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </div>
            )}
          </>
        )}

        <div className="col-span-2 flex items-center gap-2">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Note"
            aria-label="Alert note"
            className="w-20 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
          />
          <label className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-600 dark:text-slate-300 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={sound}
              onChange={(e) => setSound(e.target.checked)}
              className="rounded border-slate-300 accent-blue-600"
            />
            <span>Chime</span>
          </label>
          <button
            type="submit"
            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Arm</span>
          </button>
        </div>
      </form>

      {conditionKind === 'PRICE' && livePrice != null && livePrice > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500">
          <span>Quick offsets from live:</span>
          {[-0.05, -0.02, -0.01, 0.01, 0.02, 0.05].map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => applyPctPreset(pct)}
              className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {pct > 0 ? '+' : ''}
              {pct * 100}%
            </button>
          ))}
        </div>
      )}

      {alerts.length > 0 ? (
        <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg max-h-56 overflow-y-auto">
          {[...alerts]
            .sort(
              (a, b) =>
                Math.max(b.triggeredAtMs || 0, b.createdAtMs || 0) -
                Math.max(a.triggeredAtMs || 0, a.createdAtMs || 0)
            )
            .map((al) => {
            const isIndicator = al.conditionKind && al.conditionKind !== 'PRICE';
            return (
              <div
                key={al.id}
                className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Bell
                    className={`w-3.5 h-3.5 shrink-0 ${
                      al.active ? 'text-amber-500' : 'text-slate-400'
                    }`}
                  />
                  <span className="font-bold text-slate-900 dark:text-slate-100">{al.symbol}</span>
                  <span
                    className={
                      isIndicator
                        ? 'text-blue-600 dark:text-blue-400 font-semibold'
                        : 'text-slate-700 dark:text-slate-200 font-semibold'
                    }
                  >
                    {formatAlertSummary(al)}
                  </span>
                  {al.label && <span className="text-[11px] text-slate-400 truncate">· {al.label}</span>}
                  <span
                    className={`text-[10px] font-semibold ${
                      al.active
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : al.triggeredAtMs
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {al.active
                      ? 'Armed'
                      : al.triggeredAtMs
                        ? `Triggered ${istStamp(al.triggeredAtMs)}`
                        : 'Paused'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onToggleAlert(al.id, !al.active)}
                    title={al.active ? 'Pause alert' : 'Re-arm alert'}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800 text-[10px] hover:border-blue-500 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{al.active ? 'Pause' : 'Arm'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteAlert(al.id)}
                    aria-label={`Delete alert ${al.symbol}`}
                    className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="text-xs font-mono text-slate-400 text-center py-3">
          No alerts armed yet. Set a target price or indicator signal rule above.
        </div>
      )}
    </section>
  );
};
