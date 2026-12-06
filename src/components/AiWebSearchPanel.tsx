import React from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Globe,
  Play,
  ShieldAlert,
} from 'lucide-react';
import { AiCryptoWebResearchResponse, AiRefinedCase } from '../services/aiMarketResearch';
import { fmtCoinPrice } from '../utils/format';

interface AiWebSearchPanelProps {
  symbol: string;
  research: AiCryptoWebResearchResponse | null | undefined;
  loading: boolean;
  error: string | null | undefined;
  variant?: 'compact' | 'wide';
  canSimulate?: boolean;
  defaultChartTf?: string;
  onRunSearch: (force: boolean) => void;
  onSimulateAiCase?: (aiCase: AiRefinedCase) => void;
  onOpenChart?: (tf: string) => void;
}

export const AiWebSearchPanel: React.FC<AiWebSearchPanelProps> = ({
  symbol,
  research,
  loading,
  error,
  variant = 'wide',
  canSimulate = false,
  defaultChartTf = '1h',
  onRunSearch,
  onSimulateAiCase,
  onOpenChart,
}) => {
  const isCompact = variant === 'compact';

  const renderCaseCard = (ac: AiRefinedCase, idx: number) => {
    const isL = ac.side === 'LONG';
    return (
      <div
        key={`${ac.title}-${idx}`}
        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-2"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {ac.timeframe} · {ac.catalystLink || 'Live Catalyst + Technicals'}
            </div>
            <div className="font-bold text-xs text-slate-900 dark:text-slate-100">
              {ac.title}
            </div>
          </div>
          <span
            className={`font-mono tabular-nums text-xs font-bold shrink-0 ${
              isL ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {ac.side} · {ac.winProbPct}%
          </span>
        </div>

        {ac.triggerCondition && (
          <p className="text-[11px] text-slate-700 dark:text-slate-300">
            <strong>Trigger:</strong> {ac.triggerCondition}
          </p>
        )}
        {ac.rationale && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{ac.rationale}</p>
        )}

        <div className="grid grid-cols-4 gap-1.5 font-mono tabular-nums text-[10px] pt-1.5 border-t border-slate-200/70 dark:border-slate-800">
          <div>
            <div className="text-slate-400">Entry</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              {ac.entryPrice > 0 ? fmtCoinPrice(ac.entryPrice) : ac.entryZoneText}
            </div>
          </div>
          <div>
            <div className="text-slate-400">Stop Loss</div>
            <div className="font-bold text-rose-600 dark:text-rose-400">
              {ac.stopLoss > 0 ? fmtCoinPrice(ac.stopLoss) : '—'}
            </div>
          </div>
          <div>
            <div className="text-slate-400">Target 1</div>
            <div className="font-bold text-emerald-600 dark:text-emerald-400">
              {ac.target1 > 0 ? fmtCoinPrice(ac.target1) : '—'}
            </div>
          </div>
          <div>
            <div className="text-slate-400">Target 2</div>
            <div className="font-bold text-emerald-600 dark:text-emerald-400">
              {ac.target2 > 0 ? fmtCoinPrice(ac.target2) : '—'}
            </div>
          </div>
        </div>

        {(canSimulate || onOpenChart) && (
          <div className="flex items-center justify-end gap-1.5 pt-1">
            {canSimulate && onSimulateAiCase && (
              <button
                type="button"
                onClick={() => onSimulateAiCase(ac)}
                className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Play className="w-2.5 h-2.5" />
                <span>Simulate AI Case</span>
              </button>
            )}
            {onOpenChart && (
              <button
                type="button"
                onClick={() => onOpenChart(ac.timeframe || defaultChartTf)}
                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
              >
                Chart ({ac.timeframe || defaultChartTf})
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3.5">
      {error && (
        <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2 text-[11px]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => onRunSearch(true)}
            className="px-2.5 py-1 rounded bg-rose-600 text-white text-[10px] font-semibold cursor-pointer"
          >
            Retry AI Search
          </button>
        </div>
      )}

      {loading && !research && (
        <div className="p-6 rounded-xl border border-indigo-500/30 bg-indigo-500/5 text-center space-y-2">
          <Globe className="w-5 h-5 text-indigo-600 dark:text-indigo-400 animate-spin mx-auto" />
          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Running live Google Search for {symbol}…
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Checking institutional flows, macro drivers, liquidation clusters, and building AI-refined Entry/Exit scenarios.
          </p>
        </div>
      )}

      {!loading && !research && !error && (
        <div
          className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 ${
            isCompact ? 'p-5 text-center space-y-3' : 'p-4 flex flex-wrap items-center justify-between gap-3'
          }`}
        >
          {isCompact ? (
            <>
              <Globe className="w-6 h-6 text-indigo-500 mx-auto" />
              <div className="space-y-1">
                <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Search Live Catalysts &amp; News for {symbol}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Fuses live Google Search news &amp; macro flows with OI, funding, liquidations, and 4-TF chart levels.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onRunSearch(false)}
                className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Run AI Web Search</span>
              </button>
            </>
          ) : (
            <>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Run AI Web Search to inspect real-time headlines, macro/institutional catalysts, event risks, and AI-refined Entry/Exit scenarios grounded with verified sources.
              </p>
              <button
                type="button"
                onClick={() => onRunSearch(false)}
                className="px-3 py-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-semibold text-[11px] cursor-pointer whitespace-nowrap"
              >
                Search {symbol} News &amp; Catalysts
              </button>
            </>
          )}
        </div>
      )}

      {research && (
        <div className="space-y-3.5">
          {/* AI Summary Verdict */}
          <div className="p-3.5 rounded-xl border border-indigo-500/30 bg-indigo-500/5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`font-bold text-xs ${
                  research.research.marketSentiment === 'BULLISH'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : research.research.marketSentiment === 'BEARISH'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {research.research.marketSentiment} WEB SENTIMENT · {research.research.confidencePct}% CONFIDENCE
              </span>
              <span className="font-mono text-[10px] text-slate-400">
                {new Date(research.fetchedAt).toLocaleTimeString()} · {research.groundingSources.length} Sources
              </span>
            </div>
            <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
              {research.research.headline}
            </h3>
            <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
              {research.research.fundamentalBrief}
            </p>
            {research.research.quantAlignmentNote && (
              <p className="text-[11px] text-indigo-700 dark:text-indigo-300 pt-1.5 border-t border-indigo-500/20">
                <strong>Model Alignment:</strong> {research.research.quantAlignmentNote}
              </p>
            )}
          </div>

          <div className={isCompact ? 'space-y-3.5' : 'grid grid-cols-1 lg:grid-cols-12 gap-4'}>
            {/* AI Cases */}
            <div className={isCompact ? 'space-y-2' : 'lg:col-span-7 space-y-2.5'}>
              {research.research.aiCases.length > 0 && (
                <>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    AI Search-Synthesized Entry / Exit Cases ({research.research.aiCases.length})
                  </div>
                  {research.research.aiCases.map(renderCaseCard)}
                </>
              )}
            </div>

            {/* Catalysts, Risks, Sources */}
            <div className={isCompact ? 'space-y-3' : 'lg:col-span-5 space-y-3'}>
              {research.research.catalysts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Real-Time Google Search Catalysts
                  </div>
                  {research.research.catalysts.map((cat, idx) => (
                    <div
                      key={`${cat.title}-${idx}`}
                      className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {cat.title}
                        </span>
                        <span
                          className={`font-mono text-[10px] font-bold shrink-0 ${
                            cat.impact === 'BULLISH'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : cat.impact === 'BEARISH'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-500'
                          }`}
                        >
                          {cat.impact} · {cat.timeframe}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">{cat.summary}</p>
                    </div>
                  ))}
                </div>
              )}

              {research.research.riskEvents.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                    <span>Event &amp; Macro Risk Watch</span>
                  </div>
                  {research.research.riskEvents.map((rk, idx) => (
                    <div
                      key={`${rk.event}-${idx}`}
                      className="p-2.5 rounded-lg border border-amber-500/25 bg-amber-500/5 space-y-0.5 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold text-slate-900 dark:text-slate-100">
                        <span>{rk.event}</span>
                        <span className="font-mono text-[10px] text-amber-600 dark:text-amber-400">
                          {rk.severity} · {rk.timing}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{rk.impactNote}</p>
                    </div>
                  ))}
                </div>
              )}

              {research.groundingSources.length > 0 && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Verified Google Search Sources ({research.groundingSources.length})
                  </div>
                  <ul className="space-y-1 max-h-36 overflow-y-auto pr-1">
                    {research.groundingSources.map((src, idx) => (
                      <li key={`${src.uri}-${idx}`}>
                        <a
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline break-all"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span>{src.title}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
