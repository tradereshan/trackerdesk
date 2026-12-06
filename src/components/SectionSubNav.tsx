import React from 'react';
import { NavGroupId, ViewId } from '../types';
import { NAV_GROUPS, VIEW_LABELS } from '../services/symbols';

interface SectionSubNavProps {
  nav: NavGroupId;
  page: ViewId;
  compact?: boolean;
  onSelectView: (view: ViewId) => void;
}

const CRYPTO_ALIASES = new Set<ViewId>([
  'cryptoScanners',
  'networkLiqTracker',
  'opportunityFinder',
  'coinAnalysis',
]);

export const SectionSubNav: React.FC<SectionSubNavProps> = React.memo(
  ({ nav, page, compact = false, onSelectView }) => {
    const group = NAV_GROUPS.find((g) => g.id === nav);
    if (!group || group.views.length <= 1) return null;

    const activeResolvedPage: ViewId =
      nav === 'crypto' && CRYPTO_ALIASES.has(page) ? 'cryptoScanners' : page;

    return (
      <div
        className={`flex items-center justify-between gap-2 border-b border-[var(--line)] ${
          compact ? 'pb-1.5 mb-0.5' : 'pb-2 mb-1'
        }`}
      >
        <nav
          aria-label={`${group.label} views`}
          className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5"
        >
          {group.views.map((vid) => {
            const isActive = vid === activeResolvedPage;
            return (
              <button
                key={vid}
                type="button"
                onClick={() => onSelectView(vid)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                }`}
              >
                {VIEW_LABELS[vid]}
              </button>
            );
          })}
        </nav>

        <span className="hidden xl:inline text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
          {group.label} · {VIEW_LABELS[activeResolvedPage] || activeResolvedPage}
        </span>
      </div>
    );
  }
);
