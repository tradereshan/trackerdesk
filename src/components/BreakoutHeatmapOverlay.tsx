import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Flame,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Table2,
  X,
} from 'lucide-react';
import { Asset, BreakoutSetup, BreakoutTimeframe } from '../types';
import { SCAN_TIMEFRAMES, fmtSetupPrice } from '../utils/breakoutScanner';

interface BreakoutHeatmapOverlayProps {
  open: boolean;
  onClose: () => void;
  assets: Asset[];
  setups: BreakoutSetup[];
  selectedSetupId: string | null;
  loading: boolean;
  onSelectSetup: (setup: BreakoutSetup, scrollToChart?: boolean) => void;
  onSelectQuietAsset: (asset: Asset) => void;
}

type HeatmapMode = 'grid' | 'matrix';
type HeatSideFilter = 'all' | 'active' | 'LONG' | 'SHORT' | 'NEAR';

export interface AssetHeatEntry {
  asset: Asset;
  intensity: number;
  setups: BreakoutSetup[];
  byTf: Partial<Record<BreakoutTimeframe, BreakoutSetup>>;
  top: BreakoutSetup | null;
  breakoutCount: number;
  nearCount: number;
  dominantSide: 'LONG' | 'SHORT' | 'QUIET';
}

export function computeSetupIntensity(s: BreakoutSetup): number {
  const statusPts =
    s.status === 'BREAKOUT'
      ? 22
      : Math.max(4, 15 - Math.min(2.5, s.absDistancePct) * 5);
  const volPts = Math.min(15, Math.max(0, (s.rvol - 0.8) * 8));
  const raw = s.score * 0.64 + statusPts + volPts;
  return Math.round(Math.min(100, Math.max(12, raw)));
}

export function computeAssetHeatEntries(
  assets: Asset[],
  setups: BreakoutSetup[]
): AssetHeatEntry[] {
  const bySymbol = new Map<string, BreakoutSetup[]>();
  for (const s of setups) {
    const k = s.symbol.toUpperCase();
    const list = bySymbol.get(k);
    if (list) list.push(s);
    else bySymbol.set(k, [s]);
  }

  return assets
    .map((asset): AssetHeatEntry => {
      const symSetups = [...(bySymbol.get(asset.s.toUpperCase()) || [])].sort((a, b) => {
        if (a.status !== b.status) return a.status === 'BREAKOUT' ? -1 : 1;
        return b.score - a.score;
      });
      const byTf: Partial<Record<BreakoutTimeframe, BreakoutSetup>> = {};
      for (const s of symSetups) {
        if (!byTf[s.tf]) byTf[s.tf] = s;
      }

      const top = symSetups[0] || null;
      if (!top) {
        return {
          asset,
          intensity: 0,
          setups: [],
          byTf,
          top: null,
          breakoutCount: 0,
          nearCount: 0,
          dominantSide: 'QUIET',
        };
      }

      const breakoutCount = symSetups.filter((s) => s.status === 'BREAKOUT').length;
      const nearCount = symSetups.length - breakoutCount;

      const baseScore = top.score * 0.54;
      const statusPts =
        top.status === 'BREAKOUT'
          ? 20
          : Math.max(4, 14 - Math.min(2.5, top.absDistancePct) * 5);
      const volPts = Math.min(18, Math.max(0, (top.rvol - 0.8) * 9.5));
      const mtfConfluence = Math.min(14, (symSetups.length - 1) * 4 + breakoutCount * 3);
      const volRegimeBoost = top.volatilityRegime === 'EXTREME_SPIKE' ? 5 : 0;

      const intensity = Math.round(
        Math.min(100, Math.max(15, baseScore + statusPts + volPts + mtfConfluence + volRegimeBoost))
      );

      return {
        asset,
        intensity,
        setups: symSetups,
        byTf,
        top,
        breakoutCount,
        nearCount,
        dominantSide: top.side,
      };
    })
    .sort((a, b) => {
      if (b.intensity !== a.intensity) return b.intensity - a.intensity;
      if (Boolean(a.asset.core) !== Boolean(b.asset.core)) return a.asset.core ? -1 : 1;
      return a.asset.l.localeCompare(b.asset.l);
    });
}

function tileSurfaceClass(entry: AssetHeatEntry, isSelected: boolean): string {
  const ring = isSelected ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-slate-950' : '';
  const { top, intensity } = entry;
  if (!top) {
    return `bg-slate-50/80 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 ${ring}`;
  }

  if (top.status === 'BREAKOUT') {
    if (top.side === 'LONG') {
      return intensity >= 74
        ? `bg-emerald-500/20 dark:bg-emerald-500/25 border-emerald-500/70 text-emerald-950 dark:text-emerald-50 hover:border-emerald-400 ${ring}`
        : `bg-emerald-500/10 dark:bg-emerald-500/15 border-emerald-500/45 text-emerald-900 dark:text-emerald-100 hover:border-emerald-400 ${ring}`;
    }
    return intensity >= 74
      ? `bg-rose-500/20 dark:bg-rose-500/25 border-rose-500/70 text-rose-950 dark:text-rose-50 hover:border-rose-400 ${ring}`
      : `bg-rose-500/10 dark:bg-rose-500/15 border-rose-500/45 text-rose-900 dark:text-rose-100 hover:border-rose-400 ${ring}`;
  }

  // NEAR BREAKOUT: testing support or resistance
  return intensity >= 58 || top.absDistancePct <= 0.45
    ? `bg-amber-500/20 dark:bg-amber-500/20 border-amber-500/60 text-amber-950 dark:text-amber-50 hover:border-amber-400 ${ring}`
    : `bg-amber-500/10 dark:bg-amber-500/12 border-amber-500/35 text-amber-900 dark:text-amber-100 hover:border-amber-400 ${ring}`;
}

function matrixCellClass(setup: BreakoutSetup | undefined, isSelected: boolean): string {
  const ring = isSelected ? 'ring-2 ring-blue-500' : '';
  if (!setup) {
    return `bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/80 dark:border-slate-800/80 text-slate-400 ${ring}`;
  }
  const intensity = computeSetupIntensity(setup);
  if (setup.status === 'BREAKOUT') {
    if (setup.side === 'LONG') {
      return intensity >= 74
        ? `bg-emerald-500/25 border-emerald-500/70 text-emerald-950 dark:text-emerald-50 hover:border-emerald-400 ${ring}`
        : `bg-emerald-500/12 border-emerald-500/45 text-emerald-900 dark:text-emerald-100 hover:border-emerald-400 ${ring}`;
    }
    return intensity >= 74
      ? `bg-rose-500/25 border-rose-500/70 text-rose-950 dark:text-rose-50 hover:border-rose-400 ${ring}`
      : `bg-rose-500/12 border-rose-500/45 text-rose-900 dark:text-rose-100 hover:border-rose-400 ${ring}`;
  }
  return intensity >= 58 || setup.absDistancePct <= 0.45
    ? `bg-amber-500/22 border-amber-500/60 text-amber-950 dark:text-amber-50 hover:border-amber-400 ${ring}`
    : `bg-amber-500/10 border-amber-500/35 text-amber-900 dark:text-amber-100 hover:border-amber-400 ${ring}`;
}

export const BreakoutHeatmapOverlay: React.FC<BreakoutHeatmapOverlayProps> = ({
  open,
  onClose,
  assets,
  setups,
  selectedSetupId,
  loading,
  onSelectSetup,
  onSelectQuietAsset,
}) => {
  const [mode, setMode] = useState<HeatmapMode>('grid');
  const [sideFilter, setSideFilter] = useState<HeatSideFilter>('all');
  const [fullscreen, setFullscreen] = useState<boolean>(false);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  const allEntries = useMemo(
    () => computeAssetHeatEntries(assets, setups),
    [assets, setups]
  );

  const counts = useMemo(() => {
    let active = 0;
    let resLong = 0;
    let supShort = 0;
    let near = 0;
    for (const e of allEntries) {
      if (e.top) {
        active += 1;
        if (e.top.side === 'LONG') resLong += 1;
        if (e.top.side === 'SHORT') supShort += 1;
        if (e.top.status === 'NEAR BREAKOUT') near += 1;
      }
    }
    return { total: allEntries.length, active, resLong, supShort, near };
  }, [allEntries]);

  const visibleEntries = useMemo(() => {
    return allEntries.filter((e) => {
      if (sideFilter === 'active') return e.top !== null;
      if (sideFilter === 'LONG') return e.top?.side === 'LONG';
      if (sideFilter === 'SHORT') return e.top?.side === 'SHORT';
      if (sideFilter === 'NEAR') return e.top?.status === 'NEAR BREAKOUT';
      return true;
    });
  }, [allEntries, sideFilter]);

  if (!open) return null;

  const content = (
    <section
      className={`td-card flex flex-col ${
        fullscreen
          ? 'w-full max-w-6xl max-h-[90vh] overflow-hidden shadow-2xl bg-white dark:bg-slate-950'
          : 'overflow-hidden'
      }`}
      aria-label="Breakout Intensity Heatmap"
    >
      {/* Header & Controls */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <Flame className="w-4 h-4 text-amber-500 shrink-0" />
            <h2 className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Breakout Intensity Heatmap
            </h2>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {counts.active}/{counts.total} active at S/R · {counts.resLong} Resistance · {counts.supShort} Support
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Quick S/R Activity Filter */}
          <div
            role="group"
            aria-label="Heatmap intensity filter"
            className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5"
          >
            {(
              [
                { id: 'all', label: `All (${counts.total})` },
                { id: 'active', label: `Active S/R (${counts.active})` },
                { id: 'LONG', label: `Res ↑ (${counts.resLong})` },
                { id: 'SHORT', label: `Sup ↓ (${counts.supShort})` },
                { id: 'NEAR', label: `Near (${counts.near})` },
              ] as { id: HeatSideFilter; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSideFilter(opt.id)}
                className={`px-2 py-1 rounded-md text-[11px] font-mono font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  sideFilter === opt.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Grid vs Multi-TF Matrix Switch */}
          <div
            role="group"
            aria-label="Heatmap layout mode"
            className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5"
          >
            <button
              type="button"
              onClick={() => setMode('grid')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                mode === 'grid'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <LayoutGrid className="w-3 h-3" />
              <span>Asset Tiles</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('matrix')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                mode === 'matrix'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Table2 className="w-3 h-3" />
              <span>Multi-TF Matrix</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            title={fullscreen ? 'Dock heatmap inline' : 'Expand fullscreen heatmap overlay'}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap shrink-0"
          >
            {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span>{fullscreen ? 'Dock' : 'Overlay'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setFullscreen(false);
              onClose();
            }}
            aria-label="Hide breakout heatmap"
            title="Hide Breakout Heatmap"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className={`p-3.5 space-y-3 ${fullscreen ? 'overflow-y-auto flex-1' : ''}`}>
        {visibleEntries.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {loading
              ? 'Scanning assets for active support & resistance breakouts…'
              : 'No listed assets match this heatmap filter.'}
          </div>
        ) : mode === 'grid' ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2.5">
            {visibleEntries.map((entry) => {
              const { asset, top, intensity } = entry;
              const isSelected = Boolean(top && selectedSetupId === top.id);
              const barColor = !top
                ? 'bg-slate-300 dark:bg-slate-700'
                : top.status === 'BREAKOUT'
                  ? top.side === 'LONG'
                    ? 'bg-emerald-500'
                    : 'bg-rose-500'
                  : 'bg-amber-500';

              return (
                <button
                  key={asset.s}
                  type="button"
                  onClick={() => {
                    if (top) {
                      onSelectSetup(top, !fullscreen);
                      if (fullscreen) setFullscreen(false);
                    } else {
                      onSelectQuietAsset(asset);
                    }
                  }}
                  className={`text-left rounded-lg border p-2.5 transition-colors cursor-pointer flex flex-col justify-between gap-2 ${tileSurfaceClass(
                    entry,
                    isSelected
                  )}`}
                  title={
                    top
                      ? `${asset.s} · ${top.tf} ${top.status} ${top.side} @ Lvl ${fmtSetupPrice(
                          top.levelPrice
                        )} · Intensity ${intensity}/100`
                      : `${asset.s} · Consolidating inside range`
                  }
                >
                  {/* Top Row: Ticker + Intensity Score */}
                  <div className="flex items-start justify-between gap-1.5 w-full">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-xs font-bold truncate">
                          {asset.l}
                        </span>
                        {asset.core && (
                          <span className="text-[10px] font-mono opacity-80">★</span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono opacity-75 truncate">
                        {top
                          ? `${top.tf} · ${top.side === 'LONG' ? 'RES' : 'SUP'} ${
                              top.status === 'BREAKOUT' ? 'BREAK' : 'TEST'
                            }`
                          : `${asset.cat?.toUpperCase() || 'SPOT'} · QUIET`}
                      </div>
                    </div>

                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div className="inline-flex items-center gap-0.5 text-xs font-bold">
                        {top ? (
                          top.side === 'LONG' ? (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowDownRight className="w-3.5 h-3.5" />
                          )
                        ) : null}
                        <span>{intensity}</span>
                      </div>
                      <div className="text-[9px] uppercase tracking-wider opacity-70">
                        INT
                      </div>
                    </div>
                  </div>

                  {/* Level & RVOL Line */}
                  <div className="font-mono text-[10px] tabular-nums space-y-1 w-full">
                    {top ? (
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate">
                          Lvl {fmtSetupPrice(top.levelPrice)}
                        </span>
                        <span className="font-semibold shrink-0">
                          {top.rvol.toFixed(1)}x
                        </span>
                      </div>
                    ) : (
                      <div className="opacity-70 truncate">Mid-range · Low trigger</div>
                    )}

                    {/* Intensity Bar */}
                    <div className="w-full h-1 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className={`h-full ${barColor}`}
                        style={{ width: `${Math.max(4, intensity)}%` }}
                      />
                    </div>

                    {/* Multi-TF Micro Strip */}
                    <div className="grid grid-cols-5 gap-1 pt-0.5">
                      {SCAN_TIMEFRAMES.map((tf) => {
                        const tfSetup = entry.byTf[tf];
                        const tfCls = !tfSetup
                          ? 'bg-black/5 dark:bg-white/5 text-current opacity-40'
                          : tfSetup.status === 'BREAKOUT'
                            ? tfSetup.side === 'LONG'
                              ? 'bg-emerald-500/35 text-emerald-950 dark:text-emerald-50 font-bold'
                              : 'bg-rose-500/35 text-rose-950 dark:text-rose-50 font-bold'
                            : 'bg-amber-500/35 text-amber-950 dark:text-amber-50 font-semibold';
                        return (
                          <span
                            key={tf}
                            className={`text-center rounded text-[9px] leading-tight py-0.5 ${tfCls}`}
                          >
                            {tf}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          /* Multi-Timeframe Intensity Matrix */
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-3">Asset · Intensity</th>
                  {SCAN_TIMEFRAMES.map((tf) => (
                    <th key={tf} className="py-2 px-2 text-center font-mono">
                      {tf}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                {visibleEntries.map((entry) => (
                  <tr
                    key={entry.asset.s}
                    className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40"
                  >
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <span className="font-bold text-slate-900 dark:text-slate-100">
                            {entry.asset.l}
                          </span>
                          <span className="ml-1.5 text-[10px] text-slate-400">
                            {entry.asset.s}
                          </span>
                        </div>
                        <span
                          className={`text-xs font-bold ${
                            entry.intensity >= 72
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : entry.intensity >= 45
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-400'
                          }`}
                        >
                          {entry.intensity}/100
                        </span>
                      </div>
                    </td>

                    {SCAN_TIMEFRAMES.map((tf) => {
                      const tfSetup = entry.byTf[tf];
                      const cellInt = tfSetup ? computeSetupIntensity(tfSetup) : 0;
                      const isSel = Boolean(tfSetup && selectedSetupId === tfSetup.id);
                      return (
                        <td key={tf} className="py-1.5 px-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (tfSetup) {
                                onSelectSetup(tfSetup, !fullscreen);
                                if (fullscreen) setFullscreen(false);
                              } else {
                                onSelectQuietAsset(entry.asset);
                              }
                            }}
                            className={`w-full rounded border px-2 py-1 text-center cursor-pointer transition-colors ${matrixCellClass(
                              tfSetup,
                              isSel
                            )}`}
                          >
                            {tfSetup ? (
                              <div className="leading-tight">
                                <div className="text-[11px] font-bold">
                                  {tfSetup.side === 'LONG' ? '↑' : '↓'}{' '}
                                  {tfSetup.status === 'BREAKOUT' ? 'BO' : 'NR'} · {cellInt}
                                </div>
                                <div className="text-[10px] opacity-80">
                                  {tfSetup.rvol.toFixed(1)}x · {tfSetup.distancePct >= 0 ? '+' : ''}
                                  {tfSetup.distancePct}%
                                </div>
                              </div>
                            ) : (
                              <span className="text-[10px]">—</span>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Color Scale Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500/70 inline-block" />
              <span>Resistance Breakout (Long)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-rose-500/70 inline-block" />
              <span>Support Breakdown (Short)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500/70 inline-block" />
              <span>Near Support / Resistance</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-400/40 inline-block" />
              <span>Quiet / Mid-Range</span>
            </span>
          </div>
          <span className="font-mono text-[10px]">
            Click any tile or cell to plot its S/R level on the Live Chart
          </span>
        </div>
      </div>
    </section>
  );

  if (fullscreen) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/65 backdrop-blur-[2px]"
        role="dialog"
        aria-modal="true"
        aria-label="Breakout Heatmap Fullscreen Overlay"
        onClick={() => setFullscreen(false)}
      >
        <div className="w-full max-w-6xl" onClick={(e) => e.stopPropagation()}>
          {content}
        </div>
      </div>
    );
  }

  return content;
};
