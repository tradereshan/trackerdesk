import React from 'react';
import {
  BarChart3,
  Briefcase,
  ChevronRight,
  Coins,
  Filter,
  Globe2,
  Landmark,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { NavGroupId, ViewId } from '../types';
import { NAV_GROUPS, VIEW_LABELS } from '../services/symbols';

export const NAV_GROUP_ICONS: Record<NavGroupId, React.ComponentType<{ className?: string }>> = {
  tv: Globe2,
  crypto: Coins,
  nseIdx: Landmark,
  nseStk: BarChart3,
  screener: Filter,
  tools: Briefcase,
};

interface WorkspaceSidebarProps {
  nav: NavGroupId;
  page: ViewId;
  expanded: boolean;
  onToggleExpand: () => void;
  onSelect: (nav: NavGroupId, view?: ViewId) => void;
}

export const WorkspaceSidebar: React.FC<WorkspaceSidebarProps> = React.memo(
  ({ nav, page, expanded, onToggleExpand, onSelect }) => {
    return (
      <aside
        aria-label="Workspace navigation"
        className={`hidden lg:flex flex-col shrink-0 border-r border-[var(--line)] bg-[var(--surface)] select-none transition-[width] duration-150 ${
          expanded ? 'w-56' : 'w-14'
        }`}
      >
        <div className="flex-1 overflow-y-auto py-2.5 px-1.5 space-y-1">
          {NAV_GROUPS.map((group) => {
            const Icon = NAV_GROUP_ICONS[group.id] || Globe2;
            const isActive = group.id === nav;

            return (
              <div key={group.id} className="space-y-1">
                <button
                  type="button"
                  onClick={() => onSelect(group.id)}
                  title={`${group.label} — ${group.sub}`}
                  className={`w-full flex items-center rounded-lg transition-colors cursor-pointer ${
                    expanded
                      ? 'px-2.5 py-2 gap-2.5 justify-between text-left'
                      : 'py-2 px-1 flex-col justify-center gap-0.5 text-center'
                  } ${
                    isActive
                      ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <div
                    className={`flex items-center min-w-0 ${
                      expanded ? 'gap-2.5' : 'flex-col gap-0.5'
                    }`}
                  >
                    <Icon
                      className={`shrink-0 ${
                        expanded ? 'w-4 h-4' : 'w-4 h-4'
                      } ${isActive ? 'text-blue-600 dark:text-blue-400' : ''}`}
                    />
                    {expanded ? (
                      <span className="text-xs truncate whitespace-nowrap">{group.label}</span>
                    ) : (
                      <span className="text-[10px] leading-tight font-medium truncate max-w-[48px]">
                        {group.label}
                      </span>
                    )}
                  </div>
                  {expanded && group.views.length > 1 && (
                    <ChevronRight
                      className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                        isActive ? 'rotate-90 text-blue-500' : 'text-slate-400'
                      }`}
                    />
                  )}
                </button>

                {expanded && isActive && group.views.length > 1 && (
                  <div className="ml-3.5 pl-2.5 border-l border-[var(--line)] space-y-0.5 py-0.5">
                    {group.views.map((v) => {
                      const activeView =
                        v === page || (group.id === 'nseStk' && v === 'yahooDaily');
                      return (
                        <button
                          key={v}
                          type="button"
                          onClick={() => onSelect(group.id, v)}
                          className={`w-full text-left px-2 py-1.5 rounded-md text-[11.5px] transition-colors cursor-pointer truncate whitespace-nowrap ${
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

        <div className="p-1.5 border-t border-[var(--line)]">
          <button
            type="button"
            onClick={onToggleExpand}
            title={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
            aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
            className="w-full h-8 rounded-lg flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
          >
            {expanded ? (
              <>
                <PanelLeftClose className="w-4 h-4 shrink-0" />
                <span className="text-[11px] font-medium whitespace-nowrap">Collapse</span>
              </>
            ) : (
              <PanelLeftOpen className="w-4 h-4 shrink-0" />
            )}
          </button>
        </div>
      </aside>
    );
  }
);
