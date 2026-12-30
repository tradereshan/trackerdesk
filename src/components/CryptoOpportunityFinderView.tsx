import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Compass,
  Flame,
  Globe,
  Layers,
  LineChart,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  BreakoutTimeframe,
  Candle,
  SimPrefillTarget,
  SymbolSource,
} from '../types';
import {
  CollectiveFuturesCoinSnapshot,
  DetailedDerivativesSnapshot,
  GlobalCryptoNetworkMacro,
  NETWORK_DEFAULT_COINS,
  PRIME_FOCUS_COINS,
  fetchBestCandlesForPerp,
  fetchCollectiveFuturesUniverse,
  fetchDetailedDerivativesSnapshot,
  fetchGlobalCryptoNetworkMacro,
} from '../services/networkDerivativesApi';
import {
  OPPORTUNITY_TFS,
  OpportunityCandidate,
  OpportunityDirectionFilter,
  OpportunityHorizonStyle,
  TradeCaseKind,
  TradeCaseScenario,
  evaluateMultiTimeframeOpportunity,
} from '../utils/opportunityFinder';
import { evaluateLocalSignalDecision } from '../utils/signalDecisionEngine';
import {
  evaluateBtcRegimeFromCandles,
  evaluateRegimeGuard,
} from '../utils/tradeRegimeGuard';
import { readActiveBrokerId, readBrokerProfiles } from '../utils/brokerConfig';
import { fmtCoinPrice, readStorageJson, writeStorageJson } from '../utils/format';
import {
  buildAiCaseSimPrefill,
  fmtSignedPct as fmtPct,
  fmtUsdCompact,
} from '../utils/cryptoUiFormat';
import {
  AiCryptoWebResearchResponse,
  AiRefinedCase,
  AiResearchRequestError,
  buildQuantContextFromOpportunity,
  fetchAiCryptoWebResearch,
  getAllCachedAiCryptoResearch,
} from '../services/aiMarketResearch';
import { AiWebSearchPanel } from './AiWebSearchPanel';

interface CryptoOpportunityFinderViewProps {
  theme: 'slate' | 'paper';
  activeSym?: string;
  onSelectSymbol: (
    sym: string,
    src: SymbolSource,
    explicitTf?: string,
    explicitMkt?: 'spot' | 'fut'
  ) => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onOpenIndividualPage?: (sym: string) => void;
  onToast?: (msg: string) => void;
}

type UniverseScope = 'prime6' | 'core14' | 'custom';
type HorizonFilter = 'ALL' | OpportunityHorizonStyle;
type SortField = 'prob' | 'score' | 'rr' | 'aligned' | 'oi' | 'prime';
type DossierTab = 'cases' | 'aiSearch' | 'prediction' | 'levels' | 'mtf';

const STORAGE_CUSTOM_KEY = 'td-opportunity-custom-coins-v1';
const OPPORTUNITY_CACHE_TTL_MS = 90_000;

interface OpportunityScanCacheEntry {
  at: number;
  key: string;
  macro: GlobalCryptoNetworkMacro | null;
  universeCoins: CollectiveFuturesCoinSnapshot[];
  allPerps: string[];
  candlesMatrix: Record<string, Partial<Record<BreakoutTimeframe, Candle[]>>>;
  derivBySym: Record<string, DetailedDerivativesSnapshot>;
}

const OPPORTUNITY_SCAN_CACHE = new Map<string, OpportunityScanCacheEntry>();

function fmtEntryDelta(mark: number, entry: number): { short: string; full: string; atMarket: boolean } {
  if (!(mark > 0) || !(entry > 0)) return { short: '', full: '', atMarket: false };
  const pct = ((entry - mark) / mark) * 100;
  if (Math.abs(pct) <= 0.25) {
    return { short: 'At Mkt', full: 'Executable Near Market', atMarket: true };
  }
  const sign = pct >= 0 ? '+' : '';
  return {
    short: `${sign}${pct.toFixed(1)}%`,
    full: `${sign}${pct.toFixed(2)}% vs Mark`,
    atMarket: false,
  };
}

const EXPANDED_LIQUID_COINS = [
  ...PRIME_FOCUS_COINS,
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'SUIUSDT',
  'NEARUSDT',
];

export const CryptoOpportunityFinderView: React.FC<CryptoOpportunityFinderViewProps> = ({
  theme,
  activeSym,
  onSelectSymbol,
  onSimulateSymbol,
  onOpenIndividualPage,
  onToast,
}) => {
  const isDark = theme === 'slate';
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [scope, setScope] = useState<UniverseScope>('prime6');
  const [customCoins, setCustomCoins] = useState<string[]>(() => {
    const saved = readStorageJson<string[]>(STORAGE_CUSTOM_KEY, []);
    const base = saved.length > 0 ? saved : NETWORK_DEFAULT_COINS;
    return Array.from(new Set([...PRIME_FOCUS_COINS, ...base])).map((s) => s.toUpperCase());
  });

  const [directionFilter, setDirectionFilter] = useState<OpportunityDirectionFilter>('ALL');
  const [horizonFilter, setHorizonFilter] = useState<HorizonFilter>('ALL');
  const [minProbPct, setMinProbPct] = useState<number>(52);
  const [onlyBreakoutOrSqueeze, setOnlyBreakoutOrSqueeze] = useState<boolean>(false);
  const [onlyHighConviction, setOnlyHighConviction] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortField>('prob');
  const [addInput, setAddInput] = useState<string>('');

  // Active Case selected per coin card & inside dossier
  const [activeCaseBySym, setActiveCaseBySym] = useState<Record<string, TradeCaseKind>>({});
  const [dossierTab, setDossierTab] = useState<DossierTab>('cases');

  const [macro, setMacro] = useState<GlobalCryptoNetworkMacro | null>(null);
  const [universeCoins, setUniverseCoins] = useState<CollectiveFuturesCoinSnapshot[]>([]);
  const [allPerps, setAllPerps] = useState<string[]>([]);
  const [candlesMatrix, setCandlesMatrix] = useState<
    Record<string, Partial<Record<BreakoutTimeframe, Candle[]>>>
  >({});
  const [derivBySym, setDerivBySym] = useState<Record<string, DetailedDerivativesSnapshot>>({});

  const [loading, setLoading] = useState<boolean>(true);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number>(Date.now());

  const [selectedSym, setSelectedSym] = useState<string>(() => {
    const up = (activeSym || '').trim().toUpperCase();
    return up.endsWith('USDT') ? up : 'BTCUSDT';
  });

  useEffect(() => {
    const up = (activeSym || '').trim().toUpperCase();
    if (up.endsWith('USDT')) {
      setSelectedSym(up);
    }
  }, [activeSym]);

  // Live Google Search + Gemini AI Catalyst State
  const [aiBySym, setAiBySym] = useState<Record<string, AiCryptoWebResearchResponse>>(() =>
    getAllCachedAiCryptoResearch()
  );
  const [aiLoadingSym, setAiLoadingSym] = useState<string | null>(null);
  const [aiBatchRunning, setAiBatchRunning] = useState<boolean>(false);
  const [aiErrorBySym, setAiErrorBySym] = useState<Record<string, string>>({});
  const [aiCooldownUntil, setAiCooldownUntil] = useState<number>(0);

  const activeBroker = useMemo(() => {
    const list = readBrokerProfiles();
    const id = readActiveBrokerId();
    return list.find((b) => b.id === id) || list[0];
  }, []);

  const targetSymbols = useMemo(() => {
    if (scope === 'prime6') return [...PRIME_FOCUS_COINS];
    if (scope === 'custom') return customCoins;
    return EXPANDED_LIQUID_COINS;
  }, [scope, customCoins]);

  const runFullMultiTimeframeResearch = useCallback(
    async (syms: string[], force = false) => {
      const cacheKey = [...syms].sort().join(',');
      const cached = OPPORTUNITY_SCAN_CACHE.get(cacheKey);
      if (!force && cached && Date.now() - cached.at < OPPORTUNITY_CACHE_TTL_MS) {
        setMacro(cached.macro);
        setUniverseCoins(cached.universeCoins);
        setAllPerps(cached.allPerps);
        setCandlesMatrix(cached.candlesMatrix);
        setDerivBySym(cached.derivBySym);
        setLastUpdated(cached.at);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      setScanProgress({ done: 0, total: syms.length });

      try {
        const [macroRes, uniRes] = await Promise.all([
          fetchGlobalCryptoNetworkMacro(force),
          fetchCollectiveFuturesUniverse(syms, force),
        ]);
        if (!mountedRef.current) return;

        setMacro(macroRes);
        setUniverseCoins(uniRes.coins);
        setAllPerps(uniRes.allUsdtPerps);

        // Fetch 4 timeframes (15m, 1h, 4h, 1d) + full individual derivatives snapshot per coin
        const nextMatrix: Record<string, Partial<Record<BreakoutTimeframe, Candle[]>>> = {};
        const nextDeriv: Record<string, DetailedDerivativesSnapshot> = {};
        const batchSize = 3;
        let done = 0;

        for (let i = 0; i < syms.length; i += batchSize) {
          const batch = syms.slice(i, i + batchSize);
          await Promise.all(
            batch.map(async (sym) => {
              const tfMap: Partial<Record<BreakoutTimeframe, Candle[]>> = {};
              const [candleResults, derivResult] = await Promise.all([
                Promise.allSettled(
                  OPPORTUNITY_TFS.map(async (tf) => {
                    const limit = tf === '15m' ? 140 : tf === '1h' ? 160 : tf === '4h' ? 120 : 95;
                    const res = await fetchBestCandlesForPerp(sym, tf, limit);
                    return { tf, candles: res.candles };
                  })
                ),
                fetchDetailedDerivativesSnapshot(sym, force).catch(() => null),
              ]);

              for (const r of candleResults) {
                if (r.status === 'fulfilled' && r.value.candles.length >= 30) {
                  tfMap[r.value.tf] = r.value.candles;
                }
              }
              nextMatrix[sym] = tfMap;
              if (derivResult && derivResult.markPrice > 0) {
                nextDeriv[sym] = derivResult;
              }
              done += 1;
              if (mountedRef.current) {
                setScanProgress({ done, total: syms.length });
              }
            })
          );
        }

        if (!mountedRef.current) return;
        const nowTs = Date.now();
        setCandlesMatrix(nextMatrix);
        setDerivBySym(nextDeriv);
        setLastUpdated(nowTs);
        OPPORTUNITY_SCAN_CACHE.set(cacheKey, {
          at: nowTs,
          key: cacheKey,
          macro: macroRes,
          universeCoins: uniRes.coins,
          allPerps: uniRes.allUsdtPerps,
          candlesMatrix: nextMatrix,
          derivBySym: nextDeriv,
        });
      } catch (err) {
        if (!mountedRef.current) return;
        setError(err instanceof Error ? err.message : 'Failed running individual multi-timeframe research');
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void runFullMultiTimeframeResearch(targetSymbols, false);
  }, [targetSymbols, runFullMultiTimeframeResearch]);

  const allOpportunities: OpportunityCandidate[] = useMemo(() => {
    const out: OpportunityCandidate[] = [];
    for (const coin of universeCoins) {
      const candlesByTf = candlesMatrix[coin.symbol];
      if (!candlesByTf) continue;
      const cand = evaluateMultiTimeframeOpportunity({
        coin,
        candlesByTf,
        deriv: derivBySym[coin.symbol] || null,
        broker: activeBroker,
      });
      if (cand) out.push(cand);
    }
    return out;
  }, [universeCoins, candlesMatrix, derivBySym, activeBroker]);

  const btcRegime = useMemo(() => {
    const btcPack = candlesMatrix['BTCUSDT'];
    const c1h = btcPack?.['1h'];
    if (c1h && c1h.length >= 30) return evaluateBtcRegimeFromCandles(c1h, '1h');
    const c4h = btcPack?.['4h'];
    if (c4h && c4h.length >= 30) return evaluateBtcRegimeFromCandles(c4h, '4h');
    return null;
  }, [candlesMatrix]);

  const decisionMetaBySym = useMemo(() => {
    const map: Record<
      string,
      {
        takePct: number;
        fakeoutScore: number;
        actionLabel: string;
        guardStatus: 'ALLOW' | 'CAUTION' | 'BLOCK';
        guardBadge: string;
        guardReason: string;
      }
    > = {};
    for (const o of allOpportunities) {
      const pred = o.individualPrediction;
      const isBull = o.tradeSide === 'LONG';
      const dirSign = isBull ? 1 : -1;
      const tfScore = (tf: BreakoutTimeframe) => {
        const cell = o.tfCells[tf];
        return cell ? cell.compositeScore : 0;
      };
      const gate = evaluateLocalSignalDecision({
        symbol: o.symbol,
        tf: o.executionTf || '1h',
        horizon: o.horizonStyle === 'Intraday' ? 'short' : o.horizonStyle === 'Position' ? 'macro' : 'swing',
        horizonLabel: o.horizonStyle,
        currentPrice: o.markPrice,
        regime: pred?.regime || (o.squeezeFiringAny ? 'Breakout Watch' : o.hasActiveBreakout ? (isBull ? 'Trending Bull' : 'Trending Bear') : 'Range / Chop'),
        bias: isBull ? 'BULLISH' : 'BEARISH',
        confidencePct: o.winProbPct,
        compositeScore: pred?.compositeScore ?? dirSign * (o.opportunityScore - 30),
        htfAligned: o.htfAligned,
        htfBias: o.htfAligned ? (isBull ? 'BULLISH' : 'BEARISH') : 'NEUTRAL',
        factors: [
          { name: '15m Flow', category: 'flow', score: tfScore('15m'), weight: 20, signal: tfScore('15m') >= 10 ? 'Bullish' : tfScore('15m') <= -10 ? 'Bearish' : 'Neutral', detail: '' },
          { name: '1h Structure', category: 'structure', score: tfScore('1h'), weight: 30, signal: tfScore('1h') >= 10 ? 'Bullish' : tfScore('1h') <= -10 ? 'Bearish' : 'Neutral', detail: '' },
          { name: '4h Trend', category: 'trend', score: tfScore('4h'), weight: 30, signal: tfScore('4h') >= 10 ? 'Bullish' : tfScore('4h') <= -10 ? 'Bearish' : 'Neutral', detail: '' },
          { name: 'Breakout/Sqz', category: 'pattern', score: dirSign * (o.hasActiveBreakout || o.squeezeFiringAny ? 60 : 10), weight: 20, signal: isBull ? 'Bullish' : 'Bearish', detail: '' },
        ],
        plans: [
          {
            tag: 'Primary Plan',
            title: o.strategyArchetype,
            bias: o.tradeSide,
            probabilityPct: o.winProbPct,
            entryZone: String(o.markPrice),
            stopLoss: o.stopLoss,
            target1: o.target1,
            target2: o.target2,
            rrText: `1 : ${o.rr1.toFixed(2)}`,
          },
        ],
      });
      const guard = evaluateRegimeGuard({
        symbol: o.symbol,
        side: o.tradeSide === 'SHORT' ? 'SHORT' : 'LONG',
        regime: btcRegime,
        fundingRatePct: o.fundingRatePct,
      });
      const rawAction = gate.decisions.recommendedAction.choice;
      const actionLabel =
        rawAction === 'execute_long'
          ? 'EXEC LONG'
          : rawAction === 'execute_short'
            ? 'EXEC SHORT'
            : rawAction === 'scale_in'
              ? 'SCALE IN'
              : rawAction === 'wait_pullback'
                ? 'WAIT RETEST'
                : 'HOLD FLAT';
      map[o.symbol] = {
        takePct: Math.round(gate.decisions.takeSignal.probability * 100),
        fakeoutScore: Number(gate.decisions.fakeoutRisk.score.toFixed(1)),
        actionLabel,
        guardStatus: guard.status,
        guardBadge: guard.badge,
        guardReason: guard.reason,
      };
    }
    return map;
  }, [allOpportunities, btcRegime]);

  const filteredOpportunities = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    return allOpportunities
      .filter((o) => {
        if (directionFilter !== 'ALL' && o.tradeSide !== directionFilter) return false;
        if (horizonFilter !== 'ALL' && o.horizonStyle !== horizonFilter) return false;
        if (o.winProbPct < minProbPct) return false;
        if (onlyBreakoutOrSqueeze && !o.hasActiveBreakout && !o.squeezeFiringAny) return false;
        if (onlyHighConviction) {
          const meta = decisionMetaBySym[o.symbol];
          if (!meta || meta.takePct < 55 || meta.guardStatus === 'BLOCK') return false;
        }
        if (
          q &&
          !o.symbol.includes(q) &&
          !o.baseAsset.includes(q) &&
          !o.displayName.toUpperCase().includes(q) &&
          !o.strategyArchetype.toUpperCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'prob') {
          if (b.winProbPct !== a.winProbPct) return b.winProbPct - a.winProbPct;
          return b.opportunityScore - a.opportunityScore;
        }
        if (sortBy === 'score') return b.opportunityScore - a.opportunityScore;
        if (sortBy === 'rr') return b.rr2 - a.rr2;
        if (sortBy === 'aligned') {
          if (b.alignedTfCount !== a.alignedTfCount) return b.alignedTfCount - a.alignedTfCount;
          return b.winProbPct - a.winProbPct;
        }
        if (sortBy === 'oi') return b.openInterestUsd - a.openInterestUsd;
        if (sortBy === 'prime') {
          if (a.isPrimeFocus !== b.isPrimeFocus) return a.isPrimeFocus ? -1 : 1;
          return a.primeRank - b.primeRank || b.winProbPct - a.winProbPct;
        }
        return b.winProbPct - a.winProbPct;
      });
  }, [
    allOpportunities,
    directionFilter,
    horizonFilter,
    minProbPct,
    onlyBreakoutOrSqueeze,
    onlyHighConviction,
    decisionMetaBySym,
    searchQuery,
    sortBy,
  ]);

  const selectedOpportunity = useMemo(() => {
    return (
      filteredOpportunities.find((o) => o.symbol === selectedSym) ||
      allOpportunities.find((o) => o.symbol === selectedSym) ||
      filteredOpportunities[0] ||
      allOpportunities[0] ||
      null
    );
  }, [filteredOpportunities, allOpportunities, selectedSym]);

  const getActiveCaseFor = (opp: OpportunityCandidate): TradeCaseScenario => {
    const pickedId = activeCaseBySym[opp.symbol] || opp.bestCaseId;
    return opp.cases.find((c) => c.caseId === pickedId) || opp.cases[0];
  };

  const handleSelectCase = (sym: string, caseId: TradeCaseKind) => {
    setActiveCaseBySym((prev) => ({ ...prev, [sym]: caseId }));
  };

  const handleAddCustomCoin = () => {
    let clean = addInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean) return;
    if (!clean.endsWith('USDT')) clean = `${clean}USDT`;
    if (
      allPerps.length > 0 &&
      !allPerps.includes(clean) &&
      !(PRIME_FOCUS_COINS as readonly string[]).includes(clean)
    ) {
      onToast?.(`${clean} was not found in active perpetual futures contracts.`);
      return;
    }
    const next = Array.from(new Set([...customCoins, clean]));
    setCustomCoins(next);
    writeStorageJson(STORAGE_CUSTOM_KEY, next);
    setScope('custom');
    setSelectedSym(clean);
    setAddInput('');
    onToast?.(`Added ${clean} to Custom Opportunity Finder watchlist.`);
  };

  const summary = useMemo(() => {
    const qualified = allOpportunities.filter((o) => o.winProbPct >= minProbPct);
    const longs = qualified.filter((o) => o.tradeSide === 'LONG').length;
    const shorts = qualified.filter((o) => o.tradeSide === 'SHORT').length;
    const topPick = [...allOpportunities].sort((a, b) => b.winProbPct - a.winProbPct)[0] || null;
    const totalCasesCount = allOpportunities.reduce((s, o) => s + o.cases.length, 0);
    const squeezeCount = allOpportunities.filter((o) => o.squeezeFiringAny).length;
    const activeBreakouts = allOpportunities.filter((o) => o.hasActiveBreakout).length;
    return {
      totalScanned: allOpportunities.length,
      qualifiedCount: qualified.length,
      longs,
      shorts,
      topPick,
      totalCasesCount,
      squeezeCount,
      activeBreakouts,
    };
  }, [allOpportunities, minProbPct]);

  const liquidationCommandStats = useMemo(() => {
    let totalOi = 0;
    let totalVol = 0;
    let negativeFundingCount = 0;
    let positiveFundingCount = 0;
    let topSqueezeCoin: CollectiveFuturesCoinSnapshot | null = null;
    let maxFunding = 999;

    universeCoins.forEach((c) => {
      totalOi += c.openInterestUsd || 0;
      totalVol += c.quoteVolume24h || 0;
      if (c.fundingRate < 0) {
        negativeFundingCount++;
        if (c.fundingRate < maxFunding) {
          maxFunding = c.fundingRate;
          topSqueezeCoin = c;
        }
      } else {
        positiveFundingCount++;
      }
    });

    const longLiqEst = totalOi * 0.042;
    const shortLiqEst = totalOi * 0.038;

    return {
      totalOi,
      totalVol,
      negativeFundingCount,
      positiveFundingCount,
      topSqueezeCoin: topSqueezeCoin as CollectiveFuturesCoinSnapshot | null,
      longLiqEst,
      shortLiqEst,
    };
  }, [universeCoins]);

  const simulateCase = (opp: OpportunityCandidate, c: TradeCaseScenario) => {
    if (!onSimulateSymbol) return;
    onSimulateSymbol({
      sym: opp.symbol,
      src: 'bn',
      side: c.side,
      entryPrice: c.entryPrice,
      stopLoss: c.stopLoss,
      takeProfit: c.target1,
      mode: 'levels',
    });
  };

  const simulateAiCase = (opp: OpportunityCandidate, ac: AiRefinedCase) => {
    if (!onSimulateSymbol) return;
    onSimulateSymbol(buildAiCaseSimPrefill(opp.symbol, opp.markPrice, ac));
  };

  const runAiWebSearchFor = useCallback(
    async (opp: OpportunityCandidate, force = false, openTab = false) => {
      const sym = opp.symbol;
      if (openTab) {
        setSelectedSym(sym);
        setDossierTab('aiSearch');
      }
      if (Date.now() < aiCooldownUntil) {
        const waitSec = Math.ceil((aiCooldownUntil - Date.now()) / 1000);
        const msg = `AI Search cooldown active (${waitSec}s remaining). Please wait briefly before retrying.`;
        setAiErrorBySym((prev) => ({ ...prev, [sym]: msg }));
        onToast?.(msg);
        return false;
      }

      setAiLoadingSym(sym);
      setAiErrorBySym((prev) => {
        const next = { ...prev };
        delete next[sym];
        return next;
      });

      try {
        const ctx = buildQuantContextFromOpportunity(opp);
        const res = await fetchAiCryptoWebResearch(sym, ctx, force);
        if (!mountedRef.current) return false;
        setAiBySym((prev) => ({ ...prev, [sym]: res }));
        return true;
      } catch (err) {
        if (!mountedRef.current) return false;
        let msg = err instanceof Error ? err.message : `AI web search failed for ${sym}`;
        if (err instanceof AiResearchRequestError && err.retryAfterSec) {
          setAiCooldownUntil(Date.now() + err.retryAfterSec * 1000);
        }
        if (/GEMINI_API_KEY/i.test(msg)) {
          msg = `${msg} Configure GEMINI_API_KEY in Settings > Secrets.`;
        }
        setAiErrorBySym((prev) => ({ ...prev, [sym]: msg }));
        return false;
      } finally {
        if (mountedRef.current) {
          setAiLoadingSym((cur) => (cur === sym ? null : cur));
        }
      }
    },
    [aiCooldownUntil, onToast]
  );

  const runBatchAiTop3 = useCallback(async () => {
    const targets = filteredOpportunities.slice(0, 3);
    if (!targets.length || aiBatchRunning) return;
    setAiBatchRunning(true);
    let completed = 0;
    try {
      for (const opp of targets) {
        if (!mountedRef.current) break;
        const ok = await runAiWebSearchFor(opp, false, completed === 0);
        if (ok) {
          completed += 1;
        } else {
          // Stop batch immediately if cooldown/missing key triggers
          break;
        }
      }
      if (mountedRef.current && completed > 0) {
        onToast?.(`AI Web Search completed for top ${completed} setups.`);
      }
    } finally {
      if (mountedRef.current) setAiBatchRunning(false);
    }
  }, [filteredOpportunities, aiBatchRunning, runAiWebSearchFor, onToast]);

  return (
    <div className="max-w-[1440px] mx-auto space-y-4 text-xs">
      {/* Header & Multi-Timeframe Individual Research Controls */}
      <section className="td-card p-4 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Compass className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
                Multi-Timeframe Opportunity &amp; Cases Finder
              </h1>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Runs Individual 7-Factor Derivatives, Liquidation Cluster, SMC Order Block/FVG, Volume Profile, and 15m · 1h · 4h · 1d analysis per coin to build 4 distinct Entry/Exit Cases (Breakout, Value Pullback, Liq Sweep, Counter Hedge).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {loading && scanProgress.total > 0
                ? `Deep Research ${scanProgress.done}/${scanProgress.total} (4 TFs + Liq)…`
                : `${summary.totalScanned} Coins · ${summary.totalCasesCount} Cases · ${new Date(lastUpdated).toLocaleTimeString()}`}
            </span>
            <button
              type="button"
              onClick={() => void runBatchAiTop3()}
              disabled={loading || aiBatchRunning || filteredOpportunities.length === 0}
              className="px-3 py-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Globe className={`w-3.5 h-3.5 ${aiBatchRunning ? 'animate-spin' : ''}`} />
              <span>{aiBatchRunning ? 'AI Searching Top 3…' : 'AI Search Top 3'}</span>
            </button>
            <button
              type="button"
              onClick={() => void runFullMultiTimeframeResearch(targetSymbols, true)}
              disabled={loading}
              className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Researching…' : 'Refresh Research'}</span>
            </button>
          </div>
        </div>

        {/* Scope & Filter Controls */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div
              className={`flex items-center gap-0.5 p-0.5 rounded-lg border ${
                isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'
              }`}
            >
              {(
                [
                  { id: 'prime6', label: 'Prime Focus 6' },
                  { id: 'core14', label: 'Liquid 14 Majors' },
                  { id: 'custom', label: `Watchlist (${customCoins.length})` },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setScope(item.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    scope === item.id
                      ? 'bg-blue-600 text-white'
                      : isDark
                        ? 'text-slate-300 hover:text-white'
                        : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div
              className={`flex items-center gap-0.5 p-0.5 rounded-lg border ${
                isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'
              }`}
            >
              {(['ALL', 'LONG', 'SHORT'] as const).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => setDirectionFilter(dir)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    directionFilter === dir
                      ? dir === 'LONG'
                        ? 'bg-emerald-600 text-white'
                        : dir === 'SHORT'
                          ? 'bg-rose-600 text-white'
                          : 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                      : isDark
                        ? 'text-slate-300 hover:text-white'
                        : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {dir === 'ALL' ? 'All Sides' : dir}
                </button>
              ))}
            </div>

            <div
              className={`flex items-center gap-0.5 p-0.5 rounded-lg border ${
                isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'
              }`}
            >
              {(
                [
                  { id: 'ALL', label: 'All TFs' },
                  { id: 'Intraday', label: 'Intraday' },
                  { id: 'Swing', label: 'Swing' },
                  { id: 'Position', label: 'Position' },
                ] as const
              ).map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => setHorizonFilter(h.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    horizonFilter === h.id
                      ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900'
                      : isDark
                        ? 'text-slate-300 hover:text-white'
                        : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {h.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <span>Min Win Prob:</span>
              <select
                value={minProbPct}
                onChange={(e) => setMinProbPct(Number(e.target.value))}
                className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 font-mono text-[11px] text-slate-800 dark:text-slate-100"
              >
                <option value={45}>All (≥45%)</option>
                <option value={52}>≥ 52%</option>
                <option value={60}>≥ 60%</option>
                <option value={68}>≥ 68% (A-Grade)</option>
              </select>
            </label>

            <button
              type="button"
              onClick={() => setOnlyBreakoutOrSqueeze((v) => !v)}
              className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                onlyBreakoutOrSqueeze
                  ? 'bg-amber-600 border-amber-600 text-white'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              Breakout / Squeeze Only
            </button>

            <button
              type="button"
              onClick={() => setOnlyHighConviction((v) => !v)}
              title="Filter to Decision Gate Take ≥ 55% and not blocked by BTC/Funding Guard"
              className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors inline-flex items-center gap-1 ${
                onlyHighConviction
                  ? 'bg-indigo-600 border-indigo-600 text-white'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <ShieldCheck className="w-3 h-3" />
              <span>Gate ≥ 55%</span>
            </button>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter symbol…"
                className="pl-7 pr-2.5 py-1 w-28 sm:w-32 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex items-center gap-1">
              <input
                type="text"
                value={addInput}
                onChange={(e) => setAddInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddCustomCoin()}
                placeholder="Add perp (SUI)…"
                className="px-2 py-1 w-24 sm:w-28 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={handleAddCustomCoin}
                className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>Add</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Institutional Liquidation Command Ribbon */}
      <section className="td-card p-3.5 bg-gradient-to-r from-slate-900 via-slate-900/95 to-slate-950 text-slate-100 border-slate-800 space-y-2 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-amber-500 animate-pulse" />
            <h2 className="font-bold text-xs sm:text-sm tracking-wide uppercase text-amber-400">
              Institutional Liquidation Command &amp; Cascade Matrix
            </h2>
          </div>
          <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400">
            <span>Aggregated OI: <strong className="text-slate-200">{fmtUsdCompact(liquidationCommandStats.totalOi)}</strong></span>
            <span>·</span>
            <span>24h Vol: <strong className="text-slate-200">{fmtUsdCompact(liquidationCommandStats.totalVol)}</strong></span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1 text-xs">
          <div className="p-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 space-y-1">
            <div className="text-[10.5px] text-slate-400 font-medium">Estimated Long Flush Risk Pool</div>
            <div className="font-mono font-bold text-rose-400 text-sm">
              ~{fmtUsdCompact(liquidationCommandStats.longLiqEst)}
            </div>
            <div className="text-[10px] text-slate-400">High leverage longs vulnerable to cascade</div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 space-y-1">
            <div className="text-[10.5px] text-slate-400 font-medium">Estimated Short Squeeze Pool</div>
            <div className="font-mono font-bold text-emerald-400 text-sm">
              ~{fmtUsdCompact(liquidationCommandStats.shortLiqEst)}
            </div>
            <div className="text-[10px] text-slate-400">Aggressive shorts primed for buy-back spike</div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 space-y-1">
            <div className="text-[10.5px] text-slate-400 font-medium">Funding Rate Skew</div>
            <div className="font-mono font-bold text-slate-200 text-sm flex items-center gap-2">
              <span className="text-emerald-400">{liquidationCommandStats.negativeFundingCount} Negative</span>
              <span className="text-slate-500">/</span>
              <span className="text-rose-400">{liquidationCommandStats.positiveFundingCount} Positive</span>
            </div>
            <div className="text-[10px] text-slate-400">Negative skew signals heavy short absorption</div>
          </div>

          <div className="p-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 space-y-1">
            <div className="text-[10.5px] text-slate-400 font-medium">Top Squeeze Candidate</div>
            <div className="font-mono font-bold text-blue-400 text-sm truncate">
              {liquidationCommandStats.topSqueezeCoin ? liquidationCommandStats.topSqueezeCoin.symbol : 'Scanning…'}
            </div>
            <div className="text-[10px] text-slate-400">Highest short crowding &amp; liq vulnerability</div>
          </div>
        </div>
      </section>

      {error && (
        <div className="td-card p-3 border-rose-500/40 text-rose-600 dark:text-rose-400 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => void runFullMultiTimeframeResearch(targetSymbols, true)}
            className="px-2.5 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            Retry Scan
          </button>
        </div>
      )}

      {/* 4-Card Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="td-card p-3.5 space-y-1">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Researched Setups &amp; Cases
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {summary.qualifiedCount} Coins · {summary.totalCasesCount} Cases
            </span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{summary.longs}L</span>
              {' · '}
              <span className="text-rose-600 dark:text-rose-400 font-semibold">{summary.shorts}S</span>
            </span>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            4 Entry/Exit cases built per asset
          </div>
        </div>

        <div className="td-card p-3.5 space-y-1">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Highest Conviction Case
          </div>
          {summary.topPick ? (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedSym(summary.topPick!.symbol)}
                  className="text-xl font-bold tracking-tight text-blue-600 dark:text-blue-400 hover:underline cursor-pointer text-left"
                >
                  {summary.topPick.baseAsset} {summary.topPick.tradeSide}
                </button>
                <span className="font-mono tabular-nums text-sm font-bold text-emerald-600 dark:text-emerald-400">
                  {summary.topPick.winProbPct}% Prob
                </span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                {getActiveCaseFor(summary.topPick).shortTitle} · {summary.topPick.rr2}R T2
              </div>
            </>
          ) : (
            <div className="text-sm font-mono text-slate-400">Running model…</div>
          )}
        </div>

        <div className="td-card p-3.5 space-y-1">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Breakout &amp; Squeeze Catalysts
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {summary.activeBreakouts} Breakouts
            </span>
            <span className="font-mono tabular-nums text-[11px] font-semibold text-amber-600 dark:text-amber-400">
              {summary.squeezeCount} Squeeze Coiled
            </span>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Combined with OI &amp; Liquidation Bands
          </div>
        </div>

        <div className="td-card p-3.5 space-y-1">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Crypto Network Macro
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              F&amp;G {macro?.fearGreed?.current?.value ?? '—'}
            </span>
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">
              {macro?.fearGreed?.current?.classification ?? 'Live Feed'}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            DeFi TVL {fmtUsdCompact(macro?.totalDefiTvlUsd)} · Stables {fmtUsdCompact(macro?.totalStablecoinMcapUsd)}
          </div>
        </div>
      </section>

      {/* Main Split: Multi-Case Trade Cards & Screener (left 7) + Individual Research & Cases Dossier (right 5) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-7 space-y-4 min-w-0">
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Researched Coins with Multi-Case Entries ({filteredOpportunities.length})
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Switch between Breakout, Value Pullback (SMC/POC), Liquidation Sweep, and Counter Hedge cases inside any card
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-[11px]">
                <span className="text-slate-500 dark:text-slate-400">Sort:</span>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortField)}
                  className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 font-semibold text-slate-700 dark:text-slate-200"
                >
                  <option value="prob">Best Case Win Odds %</option>
                  <option value="score">Individual Model Score</option>
                  <option value="aligned">MTF Alignment</option>
                  <option value="rr">Reward : Risk (T2)</option>
                  <option value="prime">Prime Focus 6 First</option>
                  <option value="oi">Open Interest $</option>
                </select>
              </div>
            </div>

            {loading && allOpportunities.length === 0 ? (
              <div className="grid grid-cols-1 gap-3">
                {[0, 1, 2].map((k) => (
                  <div
                    key={k}
                    className="td-card p-4 h-64 flex flex-col justify-between"
                  >
                    <div className="td-skeleton h-5 w-48" />
                    <div className="td-skeleton h-10 w-full" />
                    <div className="td-skeleton h-24 w-full" />
                    <div className="td-skeleton h-8 w-full" />
                  </div>
                ))}
              </div>
            ) : filteredOpportunities.length === 0 ? (
              <div className="td-card p-8 text-center space-y-2.5">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  No opportunities matched your active filters
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setMinProbPct(45);
                    setDirectionFilter('ALL');
                    setHorizonFilter('ALL');
                    setOnlyBreakoutOrSqueeze(false);
                    setSearchQuery('');
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white font-semibold text-xs cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredOpportunities.map((opp) => {
                  const isSel = selectedOpportunity?.symbol === opp.symbol;
                  const activeCase = getActiveCaseFor(opp);
                  const caseLong = activeCase.side === 'LONG';
                  const pred = opp.individualPrediction;

                  return (
                    <article
                      key={opp.symbol}
                      onClick={() => setSelectedSym(opp.symbol)}
                      className={`td-card p-4 space-y-3 cursor-pointer transition-colors ${
                        isSel
                          ? 'ring-2 ring-blue-500/80 border-blue-500 dark:border-blue-400'
                          : 'hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      {/* Top Header: Coin + Individual Model Verdict + 4-TF Confluence */}
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              Grade {opp.grade}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              7-Factor Model:{' '}
                              <strong
                                className={
                                  (pred?.compositeScore ?? 0) >= 14
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : (pred?.compositeScore ?? 0) <= -14
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-slate-700 dark:text-slate-300'
                                }
                              >
                                {pred?.overallBias ?? 'NEUTRAL'} (
                                {pred && pred.compositeScore >= 0 ? `+${pred.compositeScore}` : pred?.compositeScore ?? 0})
                              </strong>
                            </span>
                            {opp.isPrimeFocus && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-blue-600 dark:text-blue-400 font-semibold">
                                  Prime Focus
                                </span>
                              </>
                            )}
                          </div>

                          <div className="flex items-baseline gap-2.5 flex-wrap">
                            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                              {opp.baseAsset}
                            </h3>
                            <span className="font-mono tabular-nums text-sm font-bold text-slate-800 dark:text-slate-100">
                              {fmtCoinPrice(opp.markPrice)}
                            </span>
                            <span
                              className={`font-mono tabular-nums text-xs font-semibold ${
                                opp.priceChange24hPct >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {fmtPct(opp.priceChange24hPct)}
                            </span>
                            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                              OI {fmtUsdCompact(opp.openInterestUsd)} · Fund {fmtPct(opp.fundingRatePct, 3)}
                            </span>
                            {decisionMetaBySym[opp.symbol] && (() => {
                              const dm = decisionMetaBySym[opp.symbol];
                              return (
                                <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold">
                                  <span
                                    title={`Decision Gate: ${dm.actionLabel} · Fakeout Risk ${dm.fakeoutScore}/3`}
                                    className={`px-1.5 py-0.5 rounded border ${
                                      dm.takePct >= 60
                                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                                        : dm.takePct >= 45
                                          ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25'
                                          : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-400/25'
                                    }`}
                                  >
                                    {dm.actionLabel} · {dm.takePct}%
                                  </span>
                                  {dm.guardStatus !== 'ALLOW' && (
                                    <span
                                      title={dm.guardReason}
                                      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border ${
                                        dm.guardStatus === 'BLOCK'
                                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                                          : 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25'
                                      }`}
                                    >
                                      <ShieldAlert className="w-2.5 h-2.5" />
                                      {dm.guardBadge}
                                    </span>
                                  )}
                                </span>
                              );
                            })()}
                          </div>
                        </div>

                        {/* Right 4-TF Matrix Strip */}
                        <div className="flex items-center gap-1 font-mono tabular-nums text-[10px] shrink-0">
                          {OPPORTUNITY_TFS.map((t) => {
                            const cell = opp.tfCells[t];
                            if (!cell) return null;
                            const cls =
                              cell.bias === 'BULL'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : cell.bias === 'BEAR'
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-slate-500 dark:text-slate-400';
                            return (
                              <div
                                key={t}
                                className="px-2 py-1 rounded bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800 text-center"
                              >
                                <div className="text-slate-400 flex items-center justify-center gap-0.5">
                                  <span>{t}</span>
                                  {(cell.squeezeRegime === 'SQUEEZE_FIRING' ||
                                    cell.squeezeRegime === 'SQUEEZE_TIGHT') && (
                                    <Flame className="w-2.5 h-2.5 text-amber-500" />
                                  )}
                                </div>
                                <div className={`font-bold ${cls}`}>
                                  {cell.compositeScore > 0
                                    ? `+${cell.compositeScore}`
                                    : cell.compositeScore}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Interactive 4-Case Switcher Bar */}
                      <div
                        className={`flex flex-wrap items-center gap-1 p-1 rounded-lg border ${
                          isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'
                        }`}
                      >
                        {opp.cases.map((c) => {
                          const active = activeCase.caseId === c.caseId;
                          const delta = fmtEntryDelta(opp.markPrice, c.entryPrice);
                          return (
                            <button
                              key={c.caseId}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedSym(opp.symbol);
                                handleSelectCase(opp.symbol, c.caseId);
                              }}
                              className={`flex-1 min-w-[115px] px-2 py-1.5 rounded-md text-left transition-colors cursor-pointer ${
                                active
                                  ? 'bg-white dark:bg-slate-800 shadow-xs text-slate-900 dark:text-white'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1 text-[10px] font-bold">
                                <span className="truncate">
                                  {c.caseNumber}. {c.shortTitle}
                                  {c.isRecommended ? ' ★' : ''}
                                </span>
                                <span
                                  className={
                                    c.side === 'LONG'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }
                                >
                                  {c.side[0]} · {c.winProbPct}%
                                </span>
                              </div>
                              <div className="font-mono tabular-nums text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                @ {fmtCoinPrice(c.entryPrice)} ·{' '}
                                <span
                                  className={
                                    delta.atMarket ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''
                                  }
                                >
                                  {delta.short}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Active Case Detailed Entry / Exit Plan */}
                      <div className="space-y-2 pt-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`inline-flex items-center gap-0.5 font-bold text-xs shrink-0 ${
                                caseLong
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {caseLong ? (
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              ) : (
                                <ArrowDownRight className="w-3.5 h-3.5" />
                              )}
                              {activeCase.side} · {activeCase.tf}
                            </span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                              {activeCase.caseTitle}
                            </span>
                          </div>
                          <span className="font-mono tabular-nums text-xs font-bold text-slate-900 dark:text-slate-100 shrink-0">
                            {activeCase.winProbPct}% Odds · {activeCase.rr1}R / {activeCase.rr2}R
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          <strong className="text-slate-800 dark:text-slate-100">Trigger:</strong>{' '}
                          {activeCase.triggerCondition}{' '}
                          <span className="text-slate-500 dark:text-slate-400">
                            ({activeCase.structuralBasis})
                          </span>
                        </p>

                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono tabular-nums text-[11px] p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800">
                          <div>
                            <div className="text-[10px] text-slate-400">
                              Entry ({fmtEntryDelta(opp.markPrice, activeCase.entryPrice).short})
                            </div>
                            <div className="font-bold text-slate-900 dark:text-slate-100">
                              {fmtCoinPrice(activeCase.entryPrice)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {fmtCoinPrice(activeCase.entryZone[0])}–{fmtCoinPrice(activeCase.entryZone[1])}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-400">Stop Loss</div>
                            <div className="font-bold text-rose-600 dark:text-rose-400">
                              {fmtCoinPrice(activeCase.stopLoss)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              -{activeCase.riskPct}% (-${activeCase.appliedRiskUsd})
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-400">TP 1 ({activeCase.rr1}R)</div>
                            <div className="font-bold text-emerald-600 dark:text-emerald-400">
                              {fmtCoinPrice(activeCase.target1)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              +{activeCase.rewardT1Pct}% (+${activeCase.expectedReturnT1Usd})
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-400">TP 2 ({activeCase.rr2}R)</div>
                            <div className="font-bold text-emerald-600 dark:text-emerald-400">
                              {fmtCoinPrice(activeCase.target2)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              +{activeCase.rewardT2Pct}% (+${activeCase.expectedReturnT2Usd})
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-400">TP 3 Runner</div>
                            <div className="font-bold text-emerald-600 dark:text-emerald-400">
                              {fmtCoinPrice(activeCase.target3)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              Margin ${activeCase.marginBlockedUsd.toFixed(1)}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Optional Live AI Web Catalyst Summary Bar when fetched */}
                      {aiBySym[opp.symbol] && (
                        <div className="p-2.5 rounded-lg border border-indigo-500/30 bg-indigo-500/5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Globe className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
                              <span className="font-bold text-indigo-700 dark:text-indigo-300">
                                AI Search: {aiBySym[opp.symbol].research.marketSentiment} ·{' '}
                                {aiBySym[opp.symbol].research.confidencePct}%
                              </span>
                              <span aria-hidden="true" className="text-slate-400">
                                ·
                              </span>
                              <span className="text-slate-700 dark:text-slate-200 font-medium truncate">
                                {aiBySym[opp.symbol].research.headline}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              {aiBySym[opp.symbol].research.quantAlignmentNote ||
                                aiBySym[opp.symbol].research.fundamentalBrief}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedSym(opp.symbol);
                              setDossierTab('aiSearch');
                            }}
                            className="px-2 py-1 rounded border border-indigo-500/30 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/15 font-semibold text-[10px] cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {aiBySym[opp.symbol].research.aiCases.length} AI Cases ·{' '}
                            {aiBySym[opp.symbol].groundingSources.length} Sources
                          </button>
                        </div>
                      )}

                      {/* Card Action Row */}
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate max-w-[300px]">
                          POC {opp.smcInventory.poc1h ? fmtCoinPrice(opp.smcInventory.poc1h) : '—'} ·{' '}
                          {opp.magnetSideLabel}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void runAiWebSearchFor(opp, Boolean(aiBySym[opp.symbol]), true);
                            }}
                            disabled={aiLoadingSym === opp.symbol}
                            className="px-2.5 py-1 rounded-md border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <Globe className={`w-3 h-3 ${aiLoadingSym === opp.symbol ? 'animate-spin' : ''}`} />
                            <span>
                              {aiLoadingSym === opp.symbol
                                ? 'Searching…'
                                : aiBySym[opp.symbol]
                                  ? 'Re-Scan AI'
                                  : 'AI Search'}
                            </span>
                          </button>
                          {onSimulateSymbol && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                simulateCase(opp, activeCase);
                              }}
                              className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Play className="w-3 h-3" />
                              <span>Simulate Case {activeCase.caseNumber}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectSymbol(opp.symbol, 'bn', activeCase.tf, 'fut');
                            }}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <LineChart className="w-3 h-3 text-blue-500" />
                            <span>Chart ({activeCase.tf})</span>
                          </button>
                          {onOpenIndividualPage && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenIndividualPage(opp.symbol);
                              }}
                              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Target className="w-3 h-3 text-blue-500" />
                              <span>Deep Page</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Sticky Panel: Full Individual Research & All-Cases Dossier */}
        <aside className="xl:col-span-5 space-y-4 min-w-0 xl:sticky xl:top-14">
          {selectedOpportunity ? (
            <div className="td-card p-4 space-y-4">
              {/* Dossier Header */}
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <span>Individual Research Dossier</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedOpportunity.individualPrediction?.regime || 'Live Market'}</span>
                  </div>
                  <div className="flex items-baseline gap-2 mt-0.5">
                    <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                      {selectedOpportunity.symbol}
                    </h2>
                    <span className="font-mono tabular-nums text-sm font-semibold text-slate-700 dark:text-slate-200">
                      {fmtCoinPrice(selectedOpportunity.markPrice)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {selectedOpportunity.individualPrediction?.summaryHeadline}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <div className="text-right">
                    <div
                      className={`text-sm font-bold flex items-center justify-end gap-1 ${
                        selectedOpportunity.tradeSide === 'LONG'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {selectedOpportunity.tradeSide === 'LONG' ? (
                        <TrendingUp className="w-4 h-4" />
                      ) : (
                        <TrendingDown className="w-4 h-4" />
                      )}
                      <span>{selectedOpportunity.tradeSide} BIAS</span>
                    </div>
                    <div className="font-mono tabular-nums text-lg font-bold text-slate-900 dark:text-slate-100">
                      {selectedOpportunity.winProbPct}% Top Odds
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void runAiWebSearchFor(
                        selectedOpportunity,
                        Boolean(aiBySym[selectedOpportunity.symbol]),
                        true
                      )
                    }
                    disabled={aiLoadingSym === selectedOpportunity.symbol}
                    className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Globe
                      className={`w-3 h-3 ${
                        aiLoadingSym === selectedOpportunity.symbol ? 'animate-spin' : ''
                      }`}
                    />
                    <span>
                      {aiLoadingSym === selectedOpportunity.symbol
                        ? 'Searching Web…'
                        : aiBySym[selectedOpportunity.symbol]
                          ? 'Refresh AI Search'
                          : 'Run AI Search'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Dossier Internal Section Switcher */}
              <div
                className={`flex items-center gap-1 p-1 rounded-lg border overflow-x-auto ${
                  isDark ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'
                }`}
              >
                {(
                  [
                    { id: 'cases', label: '4 Cases' },
                    {
                      id: 'aiSearch',
                      label: aiBySym[selectedOpportunity.symbol] ? 'AI Web Search ★' : 'AI Web Search',
                    },
                    { id: 'prediction', label: '7-Factor' },
                    { id: 'levels', label: 'SMC & Liq' },
                    { id: 'mtf', label: '4-TF' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDossierTab(t.id)}
                    className={`flex-1 px-2 py-1.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      dossierTab === t.id
                        ? 'bg-blue-600 text-white'
                        : isDark
                          ? 'text-slate-300 hover:text-white'
                          : 'text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* TAB 1: ALL 4 TRADING CASES SIDE-BY-SIDE */}
              {dossierTab === 'cases' && (
                <div className="space-y-3">
                  {selectedOpportunity.cases.map((c) => {
                    const isLong = c.side === 'LONG';
                    return (
                      <div
                        key={c.caseId}
                        className={`p-3 rounded-lg border space-y-2 ${
                          c.isRecommended
                            ? 'border-blue-500/70 bg-blue-50/40 dark:bg-blue-950/20'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                              <span className="font-semibold text-slate-700 dark:text-slate-200">
                                {c.confidenceLabel}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{c.styleTag}</span>
                              <span aria-hidden="true">·</span>
                              <span>{c.tf} ({c.horizonStyle})</span>
                              {c.isRecommended && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-blue-600 dark:text-blue-400 font-bold">
                                    Recommended
                                  </span>
                                </>
                              )}
                            </div>
                            <div className="font-bold text-xs text-slate-900 dark:text-slate-100 mt-0.5">
                              {c.caseTitle}
                            </div>
                          </div>

                          <div className="text-right font-mono tabular-nums">
                            <div
                              className={`text-xs font-bold ${
                                isLong
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {c.side} · {c.winProbPct}%
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {c.rr1}R / {c.rr2}R
                            </div>
                          </div>
                        </div>

                        <p className="text-[11px] text-slate-600 dark:text-slate-300">
                          <strong className="text-slate-800 dark:text-slate-100">Trigger:</strong>{' '}
                          {c.triggerCondition}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          <strong className="text-slate-700 dark:text-slate-300">Research Basis:</strong>{' '}
                          {c.structuralBasis}
                        </p>

                        <div className="grid grid-cols-5 gap-1.5 font-mono tabular-nums text-[10px] pt-1 border-t border-slate-200/70 dark:border-slate-800">
                          <div>
                            <div className="text-slate-400">
                              Entry ({fmtEntryDelta(selectedOpportunity.markPrice, c.entryPrice).short})
                            </div>
                            <div className="font-bold text-slate-900 dark:text-slate-100">
                              {fmtCoinPrice(c.entryPrice)}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-400">SL</div>
                            <div className="font-bold text-rose-600 dark:text-rose-400">
                              {fmtCoinPrice(c.stopLoss)}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-400">TP1</div>
                            <div className="font-bold text-emerald-600 dark:text-emerald-400">
                              {fmtCoinPrice(c.target1)}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-400">TP2</div>
                            <div className="font-bold text-emerald-600 dark:text-emerald-400">
                              {fmtCoinPrice(c.target2)}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-400">TP3</div>
                            <div className="font-bold text-emerald-600 dark:text-emerald-400">
                              {fmtCoinPrice(c.target3)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800">
                          <span className="font-mono tabular-nums text-[10px] text-slate-500">
                            0.01L: Risk -${c.appliedRiskUsd} · T1 +${c.expectedReturnT1Usd} · T2 +${c.expectedReturnT2Usd}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {onSimulateSymbol && (
                              <button
                                type="button"
                                onClick={() => simulateCase(selectedOpportunity, c)}
                                className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Play className="w-2.5 h-2.5" />
                                <span>Sim</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onSelectSymbol(selectedOpportunity.symbol, 'bn', c.tf, 'fut')}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                            >
                              {c.tf} Chart
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* TAB 1B: AI GOOGLE SEARCH CATALYSTS, EVENT RISKS & AI-REFINED CASES */}
              {dossierTab === 'aiSearch' && (
                <AiWebSearchPanel
                  symbol={selectedOpportunity.symbol}
                  research={aiBySym[selectedOpportunity.symbol]}
                  loading={aiLoadingSym === selectedOpportunity.symbol}
                  error={aiErrorBySym[selectedOpportunity.symbol]}
                  variant="compact"
                  canSimulate={Boolean(onSimulateSymbol)}
                  defaultChartTf={selectedOpportunity.executionTf}
                  onRunSearch={(force) => void runAiWebSearchFor(selectedOpportunity, force, true)}
                  onSimulateAiCase={(ac) => simulateAiCase(selectedOpportunity, ac)}
                  onOpenChart={(chartTf) =>
                    onSelectSymbol(selectedOpportunity.symbol, 'bn', chartTf, 'fut')
                  }
                />
              )}

              {/* TAB 2: 7-FACTOR MODEL & 3 HORIZON FORECASTS */}
              {dossierTab === 'prediction' && selectedOpportunity.individualPrediction && (
                <div className="space-y-4">
                  {/* 3 Horizon Targets */}
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      3-Horizon Movement Forecast
                    </div>
                    <div className="grid grid-cols-1 gap-2">
                      {selectedOpportunity.individualPrediction.horizons.map((h) => (
                        <div
                          key={h.horizon}
                          className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800 space-y-1"
                        >
                          <div className="flex items-center justify-between font-mono tabular-nums text-[11px]">
                            <span className="font-sans font-bold text-slate-800 dark:text-slate-200">
                              {h.horizon}
                            </span>
                            <span
                              className={`font-bold ${
                                h.bias === 'BULLISH'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : h.bias === 'BEARISH'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500'
                              }`}
                            >
                              {h.bias} · Target {fmtCoinPrice(h.targetPrice)} ({fmtPct(h.targetMovePct)}) ·{' '}
                              {h.confidencePct}%
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {h.thesis} Range: {fmtCoinPrice(h.rangeLow)} – {fmtCoinPrice(h.rangeHigh)}.
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 7-Factor Quantitative Breakdown */}
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      7-Factor Derivatives &amp; Flow Model
                    </div>
                    <div className="space-y-2">
                      {selectedOpportunity.individualPrediction.factors.map((f) => {
                        const barWidth = Math.min(100, Math.max(8, Math.abs(f.score)));
                        return (
                          <div key={f.id} className="space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-medium text-slate-700 dark:text-slate-200">
                                {f.name} ({f.weightPct}%)
                              </span>
                              <span
                                className={`font-mono tabular-nums font-bold ${
                                  f.signal === 'BULLISH'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : f.signal === 'BEARISH'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-slate-500'
                                }`}
                              >
                                {f.metricValue} · {f.score >= 0 ? `+${f.score}` : f.score}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  f.signal === 'BULLISH'
                                    ? 'bg-emerald-500'
                                    : f.signal === 'BEARISH'
                                      ? 'bg-rose-500'
                                      : 'bg-slate-400'
                                }`}
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {f.explanation}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: SMC INVENTORY & MAJOR LIQUIDATION LEVELS */}
              {dossierTab === 'levels' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
                    <div className="p-2 rounded bg-slate-50 dark:bg-slate-900/70">
                      <div className="text-[10px] text-slate-400">1h Value Profile</div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">
                        POC {selectedOpportunity.smcInventory.poc1h ? fmtCoinPrice(selectedOpportunity.smcInventory.poc1h) : '—'}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {selectedOpportunity.smcInventory.val1h ? fmtCoinPrice(selectedOpportunity.smcInventory.val1h) : '—'} –{' '}
                        {selectedOpportunity.smcInventory.vah1h ? fmtCoinPrice(selectedOpportunity.smcInventory.vah1h) : '—'}
                      </div>
                    </div>
                    <div className="p-2 rounded bg-slate-50 dark:bg-slate-900/70">
                      <div className="text-[10px] text-slate-400">Order Blocks</div>
                      <div className="font-bold text-emerald-600 dark:text-emerald-400">
                        Bull {selectedOpportunity.smcInventory.bullObPrice ? fmtCoinPrice(selectedOpportunity.smcInventory.bullObPrice) : '—'}
                      </div>
                      <div className="font-bold text-rose-600 dark:text-rose-400 text-[10px]">
                        Bear {selectedOpportunity.smcInventory.bearObPrice ? fmtCoinPrice(selectedOpportunity.smcInventory.bearObPrice) : '—'}
                      </div>
                    </div>
                    <div className="p-2 rounded bg-slate-50 dark:bg-slate-900/70">
                      <div className="text-[10px] text-slate-400">Order Book (±4%)</div>
                      <div className="font-bold text-emerald-600 dark:text-emerald-400">
                        Bid {fmtUsdCompact(selectedOpportunity.smcInventory.bidWallUsd)}
                      </div>
                      <div className="font-bold text-rose-600 dark:text-rose-400 text-[10px]">
                        Ask {fmtUsdCompact(selectedOpportunity.smcInventory.askWallUsd)}
                      </div>
                    </div>
                  </div>

                  {selectedOpportunity.smcInventory.latestSweepText && (
                    <div className="text-[11px] font-medium text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 shrink-0" />
                      <span>Recent SMC Sweep: {selectedOpportunity.smcInventory.latestSweepText}</span>
                    </div>
                  )}

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse font-mono tabular-nums text-[10px]">
                      <thead>
                        <tr className="border-b border-slate-100 dark:border-slate-800 text-slate-400">
                          <th className="py-1.5 pr-2 font-sans">Level</th>
                          <th className="py-1.5 px-1.5 text-right">Price</th>
                          <th className="py-1.5 px-1.5 text-right">Open Pos</th>
                          <th className="py-1.5 px-1.5 text-right">Margin</th>
                          <th className="py-1.5 pl-1.5 text-right">Risk</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {(selectedOpportunity.individualPrediction?.majorLevels || [])
                          .slice(0, 9)
                          .map((lv) => (
                            <tr key={lv.levelId}>
                              <td className="py-1.5 pr-2 font-sans text-slate-700 dark:text-slate-200 max-w-[125px] truncate">
                                {lv.label}
                              </td>
                              <td className="py-1.5 px-1.5 text-right font-semibold text-slate-900 dark:text-slate-100">
                                {fmtCoinPrice(lv.price)} ({fmtPct(lv.distPct, 1)})
                              </td>
                              <td className="py-1.5 px-1.5 text-right text-slate-700 dark:text-slate-300">
                                {fmtUsdCompact(lv.openPositionUsd)}
                              </td>
                              <td className="py-1.5 px-1.5 text-right text-amber-600 dark:text-amber-400">
                                {fmtUsdCompact(lv.marginUsd)}
                              </td>
                              <td
                                className={`py-1.5 pl-1.5 text-right font-bold ${
                                  lv.cascadeRisk === 'EXTREME' || lv.cascadeRisk === 'HIGH'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500'
                                }`}
                              >
                                {lv.cascadeRisk}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* TAB 4: MULTI-TIMEFRAME DIAGNOSTIC MATRIX */}
              {dossierTab === 'mtf' && (
                <div className="space-y-3">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                      <thead>
                        <tr className="border-b border-slate-100 dark:border-slate-800 text-[10px] text-slate-400">
                          <th className="py-1.5 pr-2 font-sans">TF</th>
                          <th className="py-1.5 px-1.5">Bias / Score</th>
                          <th className="py-1.5 px-1.5 text-right">RSI</th>
                          <th className="py-1.5 px-1.5">Squeeze</th>
                          <th className="py-1.5 px-1.5 text-right">Quant Est</th>
                          <th className="py-1.5 pl-1.5 font-sans">Zone</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {OPPORTUNITY_TFS.map((t) => {
                          const cell = selectedOpportunity.tfCells[t];
                          if (!cell) return null;
                          return (
                            <tr key={t}>
                              <td className="py-1.5 pr-2 font-bold text-slate-800 dark:text-slate-200">
                                {t}
                              </td>
                              <td className="py-1.5 px-1.5">
                                <span
                                  className={`font-semibold ${
                                    cell.bias === 'BULL'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : cell.bias === 'BEAR'
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  {cell.bias} ({cell.compositeScore > 0 ? `+${cell.compositeScore}` : cell.compositeScore})
                                </span>
                              </td>
                              <td className="py-1.5 px-1.5 text-right text-slate-700 dark:text-slate-300">
                                {cell.rsi14}
                              </td>
                              <td className="py-1.5 px-1.5">
                                {cell.squeezeRegime.replace('SQUEEZE_', '')} ({cell.bbwPercentile}%)
                              </td>
                              <td
                                className={`py-1.5 px-1.5 text-right font-semibold ${
                                  cell.quantMovePct >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {fmtPct(cell.quantMovePct)}
                              </td>
                              <td className="py-1.5 pl-1.5 font-sans text-slate-500 dark:text-slate-400 truncate max-w-[90px]">
                                {cell.ictZone}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Research Checklist */}
                  <ul className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {selectedOpportunity.evidence.map((evText, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                        <span>{evText}</span>
                      </li>
                    ))}
                    {selectedOpportunity.riskWarnings.map((w, idx) => (
                      <li key={`w-${idx}`} className="flex items-start gap-1.5 text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                        <span>{w}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Dossier Footer Navigation */}
              {onOpenIndividualPage && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenIndividualPage(selectedOpportunity.symbol)}
                    className="flex-1 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Target className="w-3.5 h-3.5" />
                    <span>Open Full Individual Analysis Page</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSelectSymbol(
                        selectedOpportunity.symbol,
                        'bn',
                        selectedOpportunity.executionTf,
                        'fut'
                      )
                    }
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <LineChart className="w-3.5 h-3.5 text-blue-500" />
                    <span>Full Chart</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="td-card p-6 text-center text-slate-500 dark:text-slate-400">
              Select any coin to inspect its Individual Research Dossier &amp; 4 Trading Cases.
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
