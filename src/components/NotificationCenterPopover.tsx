import React, { useMemo, useState } from 'react';
import {
  Bell,
  CheckCheck,
  Play,
  RotateCcw,
  Trash2,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MacroSignal, SimPriceAlert, SymbolSource, UnifiedNotification } from '../types';
import { istStamp } from '../utils/format';
import {
  filterRecentNotifications,
  getAlertTone,
  getMacroSignalAlarmKey,
  getNotificationAlarmKey,
} from '../utils/alertDedupe';

interface NotificationCenterPopoverProps {
  open: boolean;
  notifications: UnifiedNotification[];
  macroSignals: MacroSignal[];
  armedAlerts: SimPriceAlert[];
  soundMuted: boolean;
  onClose: () => void;
  onToggleSoundMute: () => void;
  onMarkAllRead: () => void;
  onClearHistory: () => void;
  onToggleArmedAlert: (id: string, active?: boolean) => Promise<void>;
  onDeleteArmedAlert: (id: string) => Promise<void>;
  onSelectSymbol: (sym: string, src: SymbolSource) => void;
  onOpenMacroRadar: () => void;
  onOpenSimAlerts: () => void;
}

export const NotificationCenterPopover: React.FC<NotificationCenterPopoverProps> = ({
  open,
  notifications,
  macroSignals,
  armedAlerts,
  soundMuted,
  onClose,
  onToggleSoundMute,
  onMarkAllRead,
  onClearHistory,
  onToggleArmedAlert,
  onDeleteArmedAlert,
  onSelectSymbol,
  onOpenMacroRadar,
  onOpenSimAlerts,
}) => {
  const [tab, setTab] = useState<'all' | 'macro' | 'activity' | 'armed'>('all');

  const recentNotifications = useMemo(
    () => filterRecentNotifications(notifications),
    [notifications]
  );

  const sortedMacroSignals = useMemo(
    () => [...macroSignals].sort((a, b) => (b.atMs || 0) - (a.atMs || 0)),
    [macroSignals]
  );

  const sortedArmedAlerts = useMemo(
    () =>
      [...armedAlerts].sort(
        (a, b) =>
          Math.max(b.triggeredAtMs || 0, b.createdAtMs || 0) -
          Math.max(a.triggeredAtMs || 0, a.createdAtMs || 0)
      ),
    [armedAlerts]
  );

  const activeArmed = useMemo(
    () => sortedArmedAlerts.filter((a) => a.active),
    [sortedArmedAlerts]
  );
  const unreadCount = useMemo(
    () => recentNotifications.filter((n) => !n.read).length,
    [recentNotifications]
  );

  const macroAlarmKeys = useMemo(
    () => new Set(sortedMacroSignals.map((s) => getMacroSignalAlarmKey(s))),
    [sortedMacroSignals]
  );

  const visibleNotifications = useMemo(() => {
    if (tab !== 'all' || sortedMacroSignals.length === 0) return recentNotifications;
    return recentNotifications.filter((n) => !macroAlarmKeys.has(getNotificationAlarmKey(n)));
  }, [tab, recentNotifications, sortedMacroSignals.length, macroAlarmKeys]);

  if (!open) return null;

  const showMacro = tab === 'all' || tab === 'macro';
  const showActivity = tab === 'all' || tab === 'activity';
  const showArmed = tab === 'armed';

  return (
    <div
      className="fixed inset-0 z-50 sm:bg-transparent bg-slate-950/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-label="Alert & Notification Center"
        className="fixed right-2 left-2 sm:left-auto sm:right-3 top-13 sm:w-[420px] max-h-[80vh] rounded-xl border border-[var(--line-strong)] bg-[var(--card)] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="w-4 h-4 text-amber-500 shrink-0" />
            <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
              Alert &amp; Notification Center
            </h2>
            {unreadCount > 0 && (
              <span className="font-mono text-[10px] text-amber-600 dark:text-amber-400 tabular-nums">
                · {unreadCount} new
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onToggleSoundMute}
              title={soundMuted ? 'Unmute alert sounds' : 'Mute all alert sounds'}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-mono cursor-pointer transition-colors ${
                soundMuted
                  ? 'border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 bg-rose-50/60 dark:bg-rose-950/30'
                  : 'border-[var(--line)] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {soundMuted ? (
                <VolumeX className="w-3.5 h-3.5" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
              <span>{soundMuted ? 'Muted' : 'Sound On'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-Tabs + Actions */}
        <div className="px-3.5 py-2 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2 bg-[var(--card-subtle)]">
          <div className="td-segmented font-mono text-[11px]">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'macro', label: `Macro (${macroSignals.length})` },
                { id: 'activity', label: `Log (${recentNotifications.length})` },
                { id: 'armed', label: `Armed (${activeArmed.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-2 py-1 rounded-md font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 text-[10px] font-mono">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                <CheckCheck className="w-3 h-3" />
                <span>Read all</span>
              </button>
            )}
            {recentNotifications.length > 0 && (
              <button
                type="button"
                onClick={onClearHistory}
                className="text-slate-400 hover:text-rose-500 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <div className="w-full text-[10px] font-mono text-slate-400">
            2d max · Focus: India, Crypto (Top 10 + ZEC), Gold/XAUT, Silver, Crude, DXY &amp; Key FX
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
          {/* Active Macro Signals */}
          {showMacro && sortedMacroSignals.length > 0 && (
            <div className="p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Live Macro Radar ({sortedMacroSignals.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenMacroRadar();
                  }}
                  className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Open Macro Desk
                </button>
              </div>
              <div className="space-y-1.5">
                {sortedMacroSignals.map((sig, idx) => (
                  <div
                    key={`${sig.kind}-${sig.title}-${idx}`}
                    className={`rounded-lg border p-2 space-y-0.5 ${
                      sig.kind === 'opportunity'
                        ? 'border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20'
                        : sig.kind === 'warning'
                          ? 'border-rose-200/80 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-semibold ${
                          sig.kind === 'opportunity'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : sig.kind === 'warning'
                              ? 'text-rose-700 dark:text-rose-300'
                              : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {sig.title}
                      </span>
                      <span
                        className={`font-mono text-[10px] font-semibold shrink-0 ${
                          sig.kind === 'warning'
                            ? 'text-rose-600 dark:text-rose-400'
                            : sig.kind === 'opportunity'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {sig.atMs ? istStamp(sig.atMs) : sig.kind}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                      {sig.detail}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Unified Alert / Fill / Breakout Log */}
          {showActivity && (
            <div className="p-3 space-y-1.5">
              {tab === 'all' && (
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Recent Triggers &amp; Fills
                </div>
              )}
              {visibleNotifications.length === 0 ? (
                <div className="py-6 text-center text-[11px] text-slate-400 font-mono">
                  {recentNotifications.length > 0 && tab === 'all'
                    ? 'All active alerts are shown in Live Macro Radar above.'
                    : 'No alerts in the last 2 days for your India, Crypto & Gold focus list.'}
                </div>
              ) : (
                <div className="space-y-1">
                  {visibleNotifications.map((n) => {
                    const tone = getAlertTone(n);
                    return (
                      <div
                        key={n.id}
                        className={`rounded-lg border px-2.5 py-2 flex items-start justify-between gap-2 ${
                          n.read
                            ? 'border-slate-100 dark:border-slate-800/70'
                            : tone === 'bull'
                              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                              : tone === 'bear'
                                ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20'
                                : 'border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20'
                        }`}
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div
                            className={`text-[11px] leading-snug font-medium ${
                              tone === 'bull'
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : tone === 'bear'
                                  ? 'text-rose-700 dark:text-rose-300'
                                  : 'text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {n.message}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {n.category} · {istStamp(n.atMs)}
                          </div>
                        </div>
                        {n.symbol && n.source && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onSelectSymbol(n.symbol!, n.source!);
                            }}
                            title={`Open ${n.symbol} chart`}
                            className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-blue-600 cursor-pointer shrink-0"
                          >
                            <TrendingUp className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Armed Price Alerts */}
          {showArmed && (
            <div className="p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Price Alerts ({sortedArmedAlerts.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSimAlerts();
                  }}
                  className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Create / Manage Alerts
                </button>
              </div>
              {sortedArmedAlerts.length === 0 ? (
                <div className="py-6 text-center text-[11px] text-slate-400 font-mono">
                  No armed alerts yet. Use the Simulator Alerts tab or chart Simulate menu.
                </div>
              ) : (
                <div className="space-y-1">
                  {sortedArmedAlerts.map((al) => {
                    const kind = al.conditionKind || 'PRICE';
                    const isBull =
                      kind === 'PRICE'
                        ? al.direction === 'ABOVE'
                        : kind === 'RSI_BELOW' || kind === 'EMA_GOLDEN' || kind === 'SUPERTREND_BULL';
                    const ruleText =
                      kind === 'PRICE'
                        ? `${al.direction === 'ABOVE' ? '≥' : '≤'} ${al.targetPrice}`
                        : kind === 'RSI_ABOVE'
                          ? `RSI ≥ ${al.threshold ?? 70} (${al.tf || '1h'})`
                          : kind === 'RSI_BELOW'
                            ? `RSI ≤ ${al.threshold ?? 30} (${al.tf || '1h'})`
                            : kind === 'EMA_GOLDEN'
                              ? `EMA 20>50 (${al.tf || '1h'})`
                              : kind === 'EMA_DEATH'
                                ? `EMA 20<50 (${al.tf || '1h'})`
                                : kind === 'SUPERTREND_BULL'
                                  ? `ST Bull (${al.tf || '1h'})`
                                  : kind === 'SUPERTREND_BEAR'
                                    ? `ST Bear (${al.tf || '1h'})`
                                    : `Vol ≥ ${al.threshold ?? 2.5}x (${al.tf || '1h'})`;
                    return (
                      <div
                        key={al.id}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-2 flex items-center justify-between gap-2 font-mono text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {al.symbol}{' '}
                            <span
                              className={
                                isBull
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }
                            >
                              {ruleText}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {al.active ? 'Armed' : 'Triggered / Paused'}
                            {al.label ? ` · ${al.label}` : ''}
                          </div>
                        </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleArmedAlert(al.id)}
                          title={al.active ? 'Pause alert' : 'Re-arm alert'}
                          className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-blue-600 cursor-pointer"
                        >
                          {al.active ? (
                            <Play className="w-3 h-3" />
                          ) : (
                            <RotateCcw className="w-3 h-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteArmedAlert(al.id)}
                          title="Delete alert"
                          className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
