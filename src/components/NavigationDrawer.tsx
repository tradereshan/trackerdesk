import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { NavGroupId, ViewId } from '../types';
import { NAV_GROUPS, VIEW_LABELS } from '../services/symbols';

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
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex">
      <div
        className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <nav
        aria-label="Main menu"
        className="relative w-72 max-w-[85vw] h-full bg-[var(--surface)] border-r border-[var(--line)] flex flex-col overflow-hidden"
      >
        <div className="h-12 px-4 border-b border-[var(--line)] flex items-center justify-between shrink-0">
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
              TrackerDesk
            </span>
            <span className="font-mono text-[10px] text-slate-400">PRO</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation menu"
            className="p-1 rounded-md text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {NAV_GROUPS.map((group) => {
            const isActiveGroup = group.id === nav;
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
                      ? 'border-blue-600/40 bg-blue-50/70 dark:bg-blue-950/30 text-slate-900 dark:text-slate-100'
                      : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div>
                    <div className="text-xs font-semibold flex items-center gap-2">
                      <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400">
                        {group.key}
                      </span>
                      <span>{group.label}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{group.sub}</div>
                  </div>
                  <span className="font-mono text-[10px] text-slate-400">{group.views.length}</span>
                </button>

                {isActiveGroup && group.views.length > 1 && (
                  <div className="pl-3 ml-2 border-l border-slate-200 dark:border-slate-800 grid grid-cols-1 gap-0.5 py-0.5">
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
                          className={`text-left px-2.5 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${
                            activeView
                              ? 'bg-blue-600 text-white font-medium'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-200'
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
      </nav>
    </div>
  );
});
