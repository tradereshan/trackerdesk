import React, { useEffect, useState } from 'react';
import { Clock, X } from 'lucide-react';
import { NavGroupId, ViewId } from '../types';
import { NAV_GROUPS, VIEW_LABELS } from '../services/symbols';
import { getLiveGlobalSessions } from '../utils/marketSessions';
import { NAV_GROUP_ICONS } from './WorkspaceSidebar';

interface NavigationDrawerProps {
  open: boolean;
  nav: NavGroupId;
  page: ViewId;
  onClose: () => void;
  onSelect: (nav: NavGroupId, view?: ViewId) => void;
}

export const NavigationDrawer: React.FC<NavigationDrawerProps> = React.memo(({
  open,
  nav,
  page,
  onClose,
  onSelect,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!open) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      if (!document.hidden) setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const istTimeStr = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  })
    .format(nowMs)
    .toUpperCase();
  const istDateStr = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  }).format(nowMs);
  const sessions = getLiveGlobalSessions(nowMs);
  const nseSession = sessions.find((s) => s.spec.id === 'india');

  return (
    <div className="fixed inset-0 z-50 flex">
      <div
        className="fixed inset-0 bg-slate-950/55 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <nav
        aria-label="Main menu"
        className="relative w-72 max-w-[85vw] h-full bg-[var(--surface)] border-r border-[var(--line)] flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="h-12 px-4 border-b border-[var(--line)] flex items-center justify-between shrink-0">
          <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            TrackerDesk
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation menu"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {NAV_GROUPS.map((group) => {
            const isActiveGroup = group.id === nav;
            const Icon = NAV_GROUP_ICONS[group.id];
            return (
              <div key={group.id} className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    if (group.views.length === 1) {
                      onSelect(group.id, group.views[0]);
                      onClose();
                    } else if (!isActiveGroup) {
                      onSelect(group.id);
                    } else {
                      onSelect(group.id, group.views[0]);
                      onClose();
                    }
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg border transition-colors flex items-center justify-between cursor-pointer ${
                    isActiveGroup
                      ? 'border-blue-600/35 bg-blue-600/10 text-slate-900 dark:text-slate-100'
                      : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActiveGroup ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{group.label}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {group.sub}
                      </div>
                    </div>
                  </div>
                  <span className="font-mono text-[10px] text-slate-400 shrink-0 ml-2">
                    {group.views.length}
                  </span>
                </button>

                {isActiveGroup && group.views.length > 1 && (
                  <div className="pl-3 ml-3 border-l border-[var(--line)] grid grid-cols-1 gap-0.5 py-0.5">
                    {group.views.map((v) => {
                      const activeView =
                        v === page || (group.id === 'nseStk' && v === 'yahooDaily');
                      return (
                        <button
                          key={v}
                          type="button"
                          onClick={() => {
                            onSelect(group.id, v);
                            onClose();
                          }}
                          className={`text-left px-2.5 py-1.5 rounded-md text-xs transition-colors cursor-pointer whitespace-nowrap truncate ${
                            activeView
                              ? 'bg-blue-600 text-white font-semibold'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {VIEW_LABELS[v]}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer: Current Indian Time (IST) + Sessions */}
        <div className="p-3 border-t border-[var(--line)] bg-slate-50/70 dark:bg-slate-900/50 space-y-2 shrink-0">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              <Clock className="w-3.5 h-3.5" />
              India Time (IST)
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                nseSession?.isOpen
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-200/80 dark:bg-slate-800 text-slate-500'
              }`}
            >
              NSE {nseSession?.isOpen ? 'OPEN' : 'OFF'}
            </span>
          </div>
          <div className="flex items-baseline justify-between font-mono">
            <span className="text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {istTimeStr}
            </span>
            <span className="text-[10.5px] text-slate-500">{istDateStr} · UTC+5:30</span>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-mono text-slate-500 dark:text-slate-400">
            {sessions
              .filter((s) => s.spec.id !== 'sydney')
              .map(({ spec, isOpen }) => (
                <span key={spec.id}>
                  {spec.shortLabel}{' '}
                  <strong className={isOpen ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                    {isOpen ? 'OPEN' : 'OFF'}
                  </strong>
                </span>
              ))}
          </div>
        </div>
      </nav>
    </div>
  );
});
