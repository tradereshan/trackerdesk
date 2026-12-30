import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Building2,
  Check,
  Coins,
  Copy,
  Cpu,
  ExternalLink,
  GitBranch,
  Globe,
  Landmark,
  Layers,
  LineChart,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { SymbolSource } from '../types';
import { fp } from '../utils/format';
import { cachedFetchJson, getCachedJsonSync, prefetchJson } from '../utils/networkCache';

interface CoinInfoTabProps {
  sym: string;
  src: SymbolSource;
  lastPrice: number | null;
  dataSource?: 'spot' | 'fut';
  theme?: 'slate' | 'paper';
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  onOpenChart: (sym?: string, src?: SymbolSource) => void;
  onToast?: (msg: string) => void;
}

interface CoinMarketPayload {
  ok: true;
  symbol: string;
  baseAsset: string;
  coingeckoId: string | null;
  name: string;
  image: string | null;
  categories: string[];
  genesisDate: string | null;
  hashingAlgorithm: string | null;
  description: string;
  links: {
    homepage: string | null;
    whitepaper: string | null;
    github: string | null;
    explorer: string | null;
    twitter: string | null;
    subreddit: string | null;
  };
  market: {
    price: number | null;
    change24hPct: number | null;
    change7dPct: number | null;
    change30dPct: number | null;
    change1yPct: number | null;
    marketCapUsd: number | null;
    fdvUsd: number | null;
    marketCapRank: number | null;
    volume24hUsd: number | null;
    circulatingSupply: number | null;
    totalSupply: number | null;
    maxSupply: number | null;
    athUsd: number | null;
    athChangePct: number | null;
    athDate: string | null;
    atlUsd: number | null;
    atlDate: string | null;
    high24h: number | null;
    low24h: number | null;
  };
  sentiment: {
    upPct: number | null;
    downPct: number | null;
    watchlistCount: number | null;
  };
  developer: {
    stars: number | null;
    forks: number | null;
    subscribers: number | null;
    commits4w: number | null;
  };
  technicalLevels: {
    high200d: number | null;
    low200d: number | null;
    ema50: number | null;
    ema200: number | null;
    fib1272: number | null;
    fib1618: number | null;
    atr14: number | null;
  };
  fetchedAt: number;
  cached: boolean;
}

interface LiveEtfItem {
  ticker: string;
  name: string;
  issuer: string;
  etfType: 'Spot ETF' | 'Futures ETF' | '2x Leveraged' | 'Trust / ETP' | 'Basket ETF';
  exchange: string;
  currency: string;
  price: number;
  prevClose: number | null;
  changeAbs: number | null;
  perf1dPct: number | null;
  perf1wPct: number | null;
  perf1mPct: number | null;
  perf3mPct: number | null;
  perfYtdPct: number | null;
  perf1yPct: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  high52w: number | null;
  low52w: number | null;
  volume: number | null;
  dollarVolume: number | null;
  aumUsd: number | null;
  expenseRatioPct: number | null;
  navPrice: number | null;
  premiumDiscountPct: number | null;
  sparkline: number[];
  updatedAt: number;
}

interface CryptoEtfsPayload {
  ok: true;
  symbol: string;
  baseAsset: string;
  hasDedicatedSpotEtf: boolean;
  etfStatusNote: string;
  benchmark: {
    ticker: string;
    label: string;
    price: number | null;
    perf1dPct: number | null;
    perf1wPct: number | null;
    perf1mPct: number | null;
    perf3mPct: number | null;
    perfYtdPct: number | null;
    perf1yPct: number | null;
  } | null;
  etfs: LiveEtfItem[];
  summary: {
    count: number;
    totalAumUsd: number;
    totalDollarVolume: number;
    avg1dPct: number | null;
    avg1wPct: number | null;
    avg1mPct: number | null;
    avgYtdPct: number | null;
    avg1yPct: number | null;
    topPerformer1d: { ticker: string; pct: number } | null;
    topPerformer1m: { ticker: string; pct: number } | null;
  };
  fetchedAt: number;
  cached: boolean;
}

interface GeminiTargetEntry {
  source: string;
  sourceType: string;
  targetPrice: number;
  targetRange?: string;
  horizon: string;
  bias: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
  confidence: string;
  rationale: string;
}

interface GeminiCoinIntelligencePayload {
  ok: true;
  symbol: string;
  baseAsset: string;
  fetchedAt: number;
  cached: boolean;
  intelligence: {
    businessSummary?: string;
    revenueAndFeeModel?: string;
    keyAdoptionHighlights?: string[];
    etfAndInstitutionalBrief?: string;
    consensusBearPrice?: number;
    consensusBasePrice?: number;
    consensusBullPrice?: number;
    targets?: GeminiTargetEntry[];
    riskFactors?: string[];
  };
  groundingSources: { title: string; uri: string }[];
  webSearchQueries: string[];
}

type PerfHorizon = '1d' | '1w' | '1m' | '3m' | 'ytd' | '1y';

const QUICK_COINS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'BNBUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'SUIUSDT',
  'LINKUSDT',
  'LTCUSDT',
  'ZECUSDT',
  'XAUTUSDT',
];

function fmtUsdBig(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—';
  if (v >= 1e12) return `$${(v / 1e12).toFixed(2)}T`;
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function fmtSupply(v: number | null | undefined, asset: string): string {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—';
  let scaled = v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (v >= 1e9) scaled = `${(v / 1e9).toFixed(2)}B`;
  else if (v >= 1e6) scaled = `${(v / 1e6).toFixed(2)}M`;
  return `${scaled} ${asset}`;
}

function fmtSignedPct(v: number | null | undefined, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

function pctTextClass(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return 'text-slate-400';
  if (v > 0) return 'text-emerald-600 dark:text-emerald-400';
  if (v < 0) return 'text-rose-600 dark:text-rose-400';
  return 'text-slate-500 dark:text-slate-400';
}

function perfForHorizon(
  item: {
    perf1dPct: number | null;
    perf1wPct: number | null;
    perf1mPct: number | null;
    perf3mPct: number | null;
    perfYtdPct: number | null;
    perf1yPct: number | null;
  } | null | undefined,
  horizon: PerfHorizon
): number | null {
  if (!item) return null;
  if (horizon === '1d') return item.perf1dPct;
  if (horizon === '1w') return item.perf1wPct;
  if (horizon === '1m') return item.perf1mPct;
  if (horizon === '3m') return item.perf3mPct;
  if (horizon === 'ytd') return item.perfYtdPct;
  return item.perf1yPct;
}

const SparklineSvg: React.FC<{ data: number[]; up: boolean }> = ({ data, up }) => {
  if (!data || data.length < 2) {
    return <span className="text-[10px] text-slate-400 font-mono">—</span>;
  }
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const w = 68;
  const h = 22;
  const pts = data
    .map((val, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - 2 - ((val - min) / span) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const stroke = up ? '#10b981' : '#f43f5e';
  return (
    <svg width={w} height={h} className="overflow-visible shrink-0" aria-hidden="true">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
};

export const CoinInfoTab: React.FC<CoinInfoTabProps> = ({
  sym,
  src,
  lastPrice,
  onSelectSymbol,
  onOpenChart,
  onToast,
}) => {
  const cleanSym = useMemo(() => {
    const raw = (sym || 'BTCUSDT').trim().toUpperCase();
    return src === 'bn' ? raw : 'BTCUSDT';
  }, [sym, src]);

  const [customInput, setCustomInput] = useState('');
  const [perfHorizon, setPerfHorizon] = useState<PerfHorizon>('1m');
  const [showFullDesc, setShowFullDesc] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);

  const [coinData, setCoinData] = useState<CoinMarketPayload | null>(() =>
    getCachedJsonSync<CoinMarketPayload>(`coin-info:${cleanSym}`, 5 * 60_000, `coin-info:${cleanSym}`, 20 * 60_000)
  );
  const [coinLoading, setCoinLoading] = useState(false);
  const [coinError, setCoinError] = useState<string | null>(null);

  const [etfData, setEtfData] = useState<CryptoEtfsPayload | null>(() =>
    getCachedJsonSync<CryptoEtfsPayload>(`crypto-etfs:${cleanSym}`, 2 * 60_000, `crypto-etfs:${cleanSym}`, 15 * 60_000)
  );
  const [etfLoading, setEtfLoading] = useState(false);
  const [etfError, setEtfError] = useState<string | null>(null);

  const [aiIntel, setAiIntel] = useState<GeminiCoinIntelligencePayload | null>(() =>
    getCachedJsonSync<GeminiCoinIntelligencePayload>(
      `gemini-coin:${cleanSym}`,
      20 * 60_000,
      `gemini-coin:${cleanSym}`,
      60 * 60_000
    )
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiCooldownSec, setAiCooldownSec] = useState<number>(0);

  const loadCoinAndEtfs = useCallback(async (targetSym: string, force = false) => {
    const q = `symbol=${encodeURIComponent(targetSym)}${force ? '&refresh=1' : ''}`;
    const cachedCoin = !force
      ? getCachedJsonSync<CoinMarketPayload>(`coin-info:${targetSym}`, 5 * 60_000, `coin-info:${targetSym}`, 20 * 60_000)
      : null;
    const cachedEtf = !force
      ? getCachedJsonSync<CryptoEtfsPayload>(`crypto-etfs:${targetSym}`, 2 * 60_000, `crypto-etfs:${targetSym}`, 15 * 60_000)
      : null;

    if (cachedCoin) setCoinData(cachedCoin);
    if (cachedEtf) setEtfData(cachedEtf);

    setCoinLoading(!cachedCoin);
    setEtfLoading(!cachedEtf);
    setCoinError(null);
    setEtfError(null);

    const coinPromise = cachedCoin
      ? Promise.resolve(cachedCoin)
      : cachedFetchJson<CoinMarketPayload>(`/api/crypto-coin-info?${q}`, {
          cacheKey: `coin-info:${targetSym}`,
          ttlMs: 5 * 60_000,
          persistKey: `coin-info:${targetSym}`,
          persistTtlMs: 20 * 60_000,
          force,
          validate: (d) => Boolean(d?.ok),
        })
          .then((d) => {
            setCoinData(d);
            return d;
          })
          .catch((err) => {
            setCoinError(err instanceof Error ? err.message : 'Unable to fetch coin fundamentals');
            return null;
          })
          .finally(() => setCoinLoading(false));

    const etfPromise = cachedEtf
      ? Promise.resolve(cachedEtf)
      : cachedFetchJson<CryptoEtfsPayload>(`/api/crypto-etfs?${q}`, {
          cacheKey: `crypto-etfs:${targetSym}`,
          ttlMs: 2 * 60_000,
          persistKey: `crypto-etfs:${targetSym}`,
          persistTtlMs: 15 * 60_000,
          force,
          validate: (d) => Boolean(d?.ok),
        })
          .then((d) => {
            setEtfData(d);
            return d;
          })
          .catch((err) => {
            setEtfError(err instanceof Error ? err.message : 'Unable to fetch ETF data');
            return null;
          })
          .finally(() => setEtfLoading(false));

    return Promise.all([coinPromise, etfPromise]);
  }, []);

  const loadAiIntelligence = useCallback(
    async (targetSym: string, name: string, price: number | null, force = false) => {
      if (aiCooldownSec > 0 && !force) {
        setAiError(`AI rate limit / quota cooldown active (${aiCooldownSec}s). Using cached & fundamental fallback data.`);
        return;
      }
      if (!force) {
        const cachedAi = getCachedJsonSync<GeminiCoinIntelligencePayload>(
          `gemini-coin:${targetSym}`,
          20 * 60_000,
          `gemini-coin:${targetSym}`,
          60 * 60_000
        );
        if (cachedAi) {
          setAiIntel(cachedAi);
          setAiLoading(false);
          setAiError(null);
          return;
        }
      }

      setAiLoading(true);
      setAiError(null);
      try {
        const res = await fetch('/api/gemini/crypto-info', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol: targetSym,
            name,
            currentPrice: price,
            force,
          }),
        });
        const j = await res.json();
        if (!res.ok || !j?.ok) {
          if (res.status === 429) {
            const sec = Number(j?.retryAfterSec) || 30;
            setAiCooldownSec(sec);
            const timer = setInterval(() => {
              setAiCooldownSec((c) => {
                if (c <= 1) {
                  clearInterval(timer);
                  return 0;
                }
                return c - 1;
              });
            }, 1000);
          }
          throw new Error(j?.error || `Request failed with status ${res.status}`);
        }
        setAiIntel(j);
        setAiCooldownSec(0);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Web intelligence request failed';
        setAiError(msg);
      } finally {
        setAiLoading(false);
      }
    },
    [aiCooldownSec]
  );

  const prefetchCoin = useCallback((pair: string) => {
    const q = `symbol=${encodeURIComponent(pair)}`;
    prefetchJson<CoinMarketPayload>(`/api/crypto-coin-info?${q}`, {
      cacheKey: `coin-info:${pair}`,
      ttlMs: 5 * 60_000,
      persistKey: `coin-info:${pair}`,
      persistTtlMs: 20 * 60_000,
    });
    prefetchJson<CryptoEtfsPayload>(`/api/crypto-etfs?${q}`, {
      cacheKey: `crypto-etfs:${pair}`,
      ttlMs: 2 * 60_000,
      persistKey: `crypto-etfs:${pair}`,
      persistTtlMs: 15 * 60_000,
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let aiDelayTimer: ReturnType<typeof setTimeout> | null = null;
    const cachedAi = getCachedJsonSync<GeminiCoinIntelligencePayload>(
      `gemini-coin:${cleanSym}`,
      20 * 60_000,
      `gemini-coin:${cleanSym}`,
      60 * 60_000
    );
    setAiIntel(cachedAi);
    setAiError(null);
    setShowFullDesc(false);

    (async () => {
      const [cData] = await loadCoinAndEtfs(cleanSym, false);
      if (cancelled) return;
      if (cachedAi) return;
      const resolvedName = cData?.name || cleanSym.replace(/USDT$/, '');
      const resolvedPrice = cData?.market?.price ?? lastPrice;
      // Debounce uncached Google-Search Gemini calls so rapid coin browsing wastes zero AI quota
      aiDelayTimer = setTimeout(() => {
        if (!cancelled) {
          void loadAiIntelligence(cleanSym, resolvedName, resolvedPrice, false);
        }
      }, 900);
    })();

    return () => {
      cancelled = true;
      if (aiDelayTimer) clearTimeout(aiDelayTimer);
    };
  }, [cleanSym, loadCoinAndEtfs, loadAiIntelligence]);

  const livePrice =
    (lastPrice != null && lastPrice > 0 ? lastPrice : null) ??
    coinData?.market?.price ??
    etfData?.benchmark?.price ??
    null;

  const baseAsset = coinData?.baseAsset || etfData?.baseAsset || cleanSym.replace(/USDT$|USDC$/i, '');
  const coinName = coinData?.name || baseAsset;

  const switchPair = (raw: string) => {
    const formatted = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!formatted) return;
    const finalSym = formatted.endsWith('USDT') || formatted.endsWith('USDC') ? formatted : `${formatted}USDT`;
    if (onSelectSymbol) {
      onSelectSymbol(finalSym, 'bn');
    }
    setCustomInput('');
  };

  const quickPairsList = useMemo(() => {
    return QUICK_COINS.includes(cleanSym) ? QUICK_COINS : [cleanSym, ...QUICK_COINS];
  }, [cleanSym]);

  const supplyPct = useMemo(() => {
    const circ = coinData?.market?.circulatingSupply;
    const maxS = coinData?.market?.maxSupply ?? coinData?.market?.totalSupply;
    if (!circ || !maxS || maxS <= 0) return null;
    return Math.min(100, Math.max(0, (circ / maxS) * 100));
  }, [coinData]);

  // Combine collected web targets + real computed technical targets
  const techTargets = useMemo(() => {
    const tl = coinData?.technicalLevels;
    if (!tl || !livePrice || livePrice <= 0) return [];
    const list: Array<{
      label: string;
      price: number;
      horizon: string;
      method: string;
    }> = [];
    if (coinData?.market?.athUsd && coinData.market.athUsd > livePrice) {
      list.push({
        label: 'All-Time High (ATH) Recovery',
        price: coinData.market.athUsd,
        horizon: 'Cycle Target',
        method: 'Historical Peak',
      });
    }
    if (tl.high200d && tl.high200d > 0) {
      list.push({
        label: '200-Day Range High Breakout',
        price: tl.high200d,
        horizon: 'Swing / Medium',
        method: '200D Price Channel',
      });
    }
    if (tl.fib1272 && tl.fib1272 > livePrice) {
      list.push({
        label: 'Fibonacci 1.272 Extension',
        price: tl.fib1272,
        horizon: 'Breakout Target',
        method: '200D Fib Projection',
      });
    }
    if (tl.fib1618 && tl.fib1618 > livePrice) {
      list.push({
        label: 'Fibonacci 1.618 Golden Extension',
        price: tl.fib1618,
        horizon: 'Expansion Target',
        method: '200D Fib Projection',
      });
    }
    if (tl.ema50 && tl.ema50 > 0) {
      list.push({
        label: '50-Day EMA Dynamic Anchor',
        price: tl.ema50,
        horizon: 'Short-Term Mean',
        method: 'Exponential MA(50)',
      });
    }
    if (tl.ema200 && tl.ema200 > 0) {
      list.push({
        label: '200-Day EMA Institutional Baseline',
        price: tl.ema200,
        horizon: 'Macro Support/Pivot',
        method: 'Exponential MA(200)',
      });
    }
    return list;
  }, [coinData, livePrice]);

  const webTargets = useMemo(() => {
    const raw = aiIntel?.intelligence?.targets;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (t) => t && typeof t.source === 'string' && Number(t.targetPrice) > 0
    );
  }, [aiIntel]);

  const targetSpectrum = useMemo(() => {
    const bear = Number(aiIntel?.intelligence?.consensusBearPrice || 0);
    const base = Number(aiIntel?.intelligence?.consensusBasePrice || 0);
    const bull = Number(aiIntel?.intelligence?.consensusBullPrice || 0);
    if (bear > 0 && bull > bear && base > 0) {
      return { bear, base, bull };
    }
    const prices = webTargets.map((t) => Number(t.targetPrice)).filter((n) => Number.isFinite(n) && n > 0);
    if (prices.length >= 2) {
      const sorted = [...prices].sort((a, b) => a - b);
      const mid = sorted[Math.floor(sorted.length / 2)];
      return { bear: sorted[0], base: mid, bull: sorted[sorted.length - 1] };
    }
    return null;
  }, [aiIntel, webTargets]);

  const benchPerfForHorizon = perfForHorizon(etfData?.benchmark, perfHorizon);
  const avgEtfPerfForHorizon = useMemo(() => {
    if (!etfData) return null;
    if (perfHorizon === '1d') return etfData.summary.avg1dPct;
    if (perfHorizon === '1w') return etfData.summary.avg1wPct;
    if (perfHorizon === '1m') return etfData.summary.avg1mPct;
    if (perfHorizon === 'ytd') return etfData.summary.avgYtdPct;
    if (perfHorizon === '1y') return etfData.summary.avg1yPct;
    const vals = etfData.etfs.map((e) => e.perf3mPct).filter((v): v is number => v != null && Number.isFinite(v));
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }, [etfData, perfHorizon]);

  const maxAbsCompare = useMemo(() => {
    const vals: number[] = [];
    if (benchPerfForHorizon != null) vals.push(Math.abs(benchPerfForHorizon));
    for (const e of etfData?.etfs || []) {
      const p = perfForHorizon(e, perfHorizon);
      if (p != null) vals.push(Math.abs(p));
    }
    return Math.max(1, ...vals);
  }, [etfData, benchPerfForHorizon, perfHorizon]);

  return (
    <div className="space-y-4">
      {/* ==================== TOP COIN HEADER & PAIR SWITCHER ==================== */}
      <section className="td-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            {coinData?.image ? (
              <img
                src={coinData.image}
                alt={coinName}
                className="w-10 h-10 rounded-full border border-slate-200 dark:border-slate-700 bg-white p-0.5 shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-blue-600/15 text-blue-600 dark:text-blue-400 flex items-center justify-center font-mono font-bold text-sm shrink-0">
                {baseAsset.slice(0, 3)}
              </div>
            )}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                  {coinName}
                </h1>
                <span className="px-2 py-0.5 rounded bg-blue-600 text-white font-mono text-[11px] font-bold">
                  {cleanSym}
                </span>
                {coinData?.market?.marketCapRank && (
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono text-[11px] font-semibold">
                    Rank #{coinData.market.marketCapRank}
                  </span>
                )}
                {etfData?.hasDedicatedSpotEtf && (
                  <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 font-mono text-[10.5px] font-semibold">
                    ETF Active
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 mt-1 font-mono text-xs tabular-nums">
                <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {livePrice != null ? fp(livePrice) : '—'}
                </span>
                {coinData?.market?.change24hPct != null && (
                  <span className={`font-semibold ${pctTextClass(coinData.market.change24hPct)}`}>
                    24h: {fmtSignedPct(coinData.market.change24hPct)}
                  </span>
                )}
                {coinData?.market?.change7dPct != null && (
                  <span className={`hidden sm:inline font-medium ${pctTextClass(coinData.market.change7dPct)}`}>
                    7d: {fmtSignedPct(coinData.market.change7dPct)}
                  </span>
                )}
                {coinData?.market?.change30dPct != null && (
                  <span className={`hidden sm:inline font-medium ${pctTextClass(coinData.market.change30dPct)}`}>
                    30d: {fmtSignedPct(coinData.market.change30dPct)}
                  </span>
                )}
                {coinData?.market?.change1yPct != null && (
                  <span className={`hidden md:inline font-medium ${pctTextClass(coinData.market.change1yPct)}`}>
                    1Y: {fmtSignedPct(coinData.market.change1yPct)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                switchPair(customInput);
              }}
              className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1"
            >
              <Search className="w-3.5 h-3.5 text-slate-400 mr-1.5" />
              <input
                type="text"
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                placeholder="Any coin (e.g. TAO, PEPE)"
                className="bg-transparent text-xs font-mono w-36 focus:outline-none text-slate-800 dark:text-slate-100"
              />
            </form>

            <button
              type="button"
              onClick={async () => {
                const [cData] = await loadCoinAndEtfs(cleanSym, true);
                await loadAiIntelligence(cleanSym, cData?.name || coinName, livePrice, true);
                onToast?.(`Refreshed live data, ETFs & targets for ${cleanSym}`);
              }}
              disabled={coinLoading || etfLoading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${coinLoading || etfLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                const lines = [
                  `${coinName} (${cleanSym}) — Market & ETF Brief`,
                  `Price: ${livePrice != null ? fp(livePrice) : '—'} | 24h: ${fmtSignedPct(coinData?.market?.change24hPct)} | MCap: ${fmtUsdBig(coinData?.market?.marketCapUsd)}`,
                ];
                if (etfData?.etfs?.length) {
                  lines.push(
                    `ETFs (${etfData.etfs.length}, Combined AUM ${fmtUsdBig(etfData.summary.totalAumUsd)}):`
                  );
                  for (const e of etfData.etfs.slice(0, 5)) {
                    lines.push(
                      `• ${e.ticker} (${e.issuer}): $${e.price.toFixed(2)} | 1D ${fmtSignedPct(e.perf1dPct)} | 1M ${fmtSignedPct(e.perf1mPct)} | YTD ${fmtSignedPct(e.perfYtdPct)} | Fee ${e.expenseRatioPct != null ? `${e.expenseRatioPct.toFixed(2)}%` : '—'}`
                    );
                  }
                }
                if (targetSpectrum) {
                  lines.push(
                    `Targets (Bear / Base / Bull): ${fp(targetSpectrum.bear)} / ${fp(targetSpectrum.base)} / ${fp(targetSpectrum.bull)}`
                  );
                }
                if (webTargets.length) {
                  lines.push('Analyst & Institutional Targets:');
                  for (const t of webTargets.slice(0, 5)) {
                    lines.push(`• ${t.source}: ${fp(t.targetPrice)} (${t.horizon}, ${t.bias})`);
                  }
                }
                if (aiIntel?.intelligence?.businessSummary) {
                  lines.push(`Thesis: ${aiIntel.intelligence.businessSummary}`);
                }
                try {
                  await navigator.clipboard.writeText(lines.join('\n'));
                  setCopiedBrief(true);
                  onToast?.(`Copied ${baseAsset} ETF & target brief`);
                  setTimeout(() => setCopiedBrief(false), 1800);
                } catch {
                  onToast?.('Clipboard unavailable');
                }
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              title="Copy Coin Info, ETF rates & price targets brief"
            >
              {copiedBrief ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-400" />
              )}
              <span>{copiedBrief ? 'Copied' : 'Copy Brief'}</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenChart(cleanSym, 'bn')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shadow-xs"
            >
              <LineChart className="w-3.5 h-3.5" />
              <span>Trade on Chart</span>
            </button>
          </div>
        </div>

        {/* Quick Coin Strip */}
        <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 overflow-x-auto pb-0.5">
          <span className="text-[11px] font-mono text-slate-400 mr-1 shrink-0">Select Coin:</span>
          {quickPairsList.map((pair) => {
            const active = pair === cleanSym;
            return (
              <button
                key={pair}
                type="button"
                onMouseEnter={() => prefetchCoin(pair)}
                onClick={() => switchPair(pair)}
                className={`px-2.5 py-1 rounded-md font-mono text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {pair.replace(/USDT$/, '')}
              </button>
            );
          })}
        </div>

        {/* Fundamental Market KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1 font-mono text-xs">
          <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="text-[10px] text-slate-400 uppercase">Market Cap</div>
            <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
              {fmtUsdBig(coinData?.market?.marketCapUsd)}
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="text-[10px] text-slate-400 uppercase">Fully Diluted (FDV)</div>
            <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
              {fmtUsdBig(coinData?.market?.fdvUsd)}
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="text-[10px] text-slate-400 uppercase">24h Volume</div>
            <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
              {fmtUsdBig(coinData?.market?.volume24hUsd)}
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="text-[10px] text-slate-400 uppercase">Circulating Supply</div>
            <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
              {fmtSupply(coinData?.market?.circulatingSupply, baseAsset)}
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="text-[10px] text-slate-400 uppercase">All-Time High</div>
            <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
              {coinData?.market?.athUsd ? fp(coinData.market.athUsd) : '—'}
              {coinData?.market?.athChangePct != null && (
                <span className="ml-1 text-[10px] text-rose-500">
                  ({coinData.market.athChangePct.toFixed(1)}%)
                </span>
              )}
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="text-[10px] text-slate-400 uppercase">24h Range</div>
            <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
              {coinData?.market?.low24h && coinData?.market?.high24h
                ? `${fp(coinData.market.low24h)} – ${fp(coinData.market.high24h)}`
                : '—'}
            </div>
          </div>
        </div>

        {coinError && (
          <div className="text-xs text-amber-600 dark:text-amber-400 font-mono">
            Note: {coinError} (showing available Binance &amp; ETF feeds)
          </div>
        )}
      </section>

      {/* ==================== SELECTED COIN ETF RATES & PERFORMANCE ==================== */}
      <section className="td-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Landmark className="w-4 h-4 text-blue-500" />
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                {baseAsset} ETF Rates &amp; Live Performance
              </h2>
              {etfData && (
                <span
                  className={`px-2 py-0.5 rounded font-mono text-[10.5px] font-semibold ${
                    etfData.hasDedicatedSpotEtf
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {etfData.hasDedicatedSpotEtf ? 'Spot / Futures ETFs Live' : 'Trusts & Crypto Basket ETFs'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {etfData?.etfStatusNote ||
                `Loading live ETF rates, AUM, daily volume, and multi-horizon returns for ${baseAsset}...`}
            </p>
          </div>

          {/* Performance Horizon Selector */}
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs font-mono shrink-0">
            {(
              [
                { id: '1d', label: '1D' },
                { id: '1w', label: '1W' },
                { id: '1m', label: '1M' },
                { id: '3m', label: '3M' },
                { id: 'ytd', label: 'YTD' },
                { id: '1y', label: '1Y' },
              ] as const
            ).map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => setPerfHorizon(h.id)}
                className={`px-2 py-1 rounded cursor-pointer transition-colors ${
                  perfHorizon === h.id
                    ? 'bg-blue-600 text-white font-bold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {h.label}
              </button>
            ))}
          </div>
        </div>

        {/* ETF Summary Strip */}
        {etfData && etfData.etfs.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono text-xs">
            <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
              <div className="text-[10px] text-slate-400 uppercase">Tracked ETFs / Funds</div>
              <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {etfData.summary.count} Funds
              </div>
            </div>
            <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
              <div className="text-[10px] text-slate-400 uppercase">Combined AUM</div>
              <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {fmtUsdBig(etfData.summary.totalAumUsd)}
              </div>
            </div>
            <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
              <div className="text-[10px] text-slate-400 uppercase">24h Dollar Volume</div>
              <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {fmtUsdBig(etfData.summary.totalDollarVolume)}
              </div>
            </div>
            <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
              <div className="text-[10px] text-slate-400 uppercase">
                Avg ETF ({perfHorizon.toUpperCase()}) vs Spot
              </div>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className={`font-bold ${pctTextClass(avgEtfPerfForHorizon)}`}>
                  {fmtSignedPct(avgEtfPerfForHorizon)}
                </span>
                {benchPerfForHorizon != null && (
                  <span className="text-[10px] text-slate-400">
                    (Coin {fmtSignedPct(benchPerfForHorizon)})
                  </span>
                )}
              </div>
            </div>
            <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
              <div className="text-[10px] text-slate-400 uppercase">Top 1D / 1M Leader</div>
              <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                {etfData.summary.topPerformer1d ? (
                  <span className={pctTextClass(etfData.summary.topPerformer1d.pct)}>
                    {etfData.summary.topPerformer1d.ticker} ({fmtSignedPct(etfData.summary.topPerformer1d.pct)})
                  </span>
                ) : (
                  '—'
                )}
              </div>
            </div>
          </div>
        )}

        {/* ETF vs Underlying Spot Coin Performance Comparison Bars */}
        {etfData && etfData.etfs.length > 0 && (
          <div className="p-3.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {perfHorizon.toUpperCase()} Performance Comparison: ETFs vs Underlying {baseAsset} Spot
              </span>
              <span className="font-mono text-[10.5px] text-slate-400">
                Real Daily Historical Returns
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-xs font-mono">
              {etfData.benchmark && (
                <div className="flex items-center gap-2.5">
                  <span className="w-16 font-bold text-blue-600 dark:text-blue-400 shrink-0">
                    {baseAsset} Spot
                  </span>
                  <div className="flex-1 h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        (benchPerfForHorizon ?? 0) >= 0 ? 'bg-blue-500' : 'bg-rose-500'
                      }`}
                      style={{
                        width: `${Math.min(100, Math.max(4, (Math.abs(benchPerfForHorizon ?? 0) / maxAbsCompare) * 100))}%`,
                      }}
                    />
                  </div>
                  <span className={`w-16 text-right font-bold ${pctTextClass(benchPerfForHorizon)}`}>
                    {fmtSignedPct(benchPerfForHorizon)}
                  </span>
                </div>
              )}

              {etfData.etfs.slice(0, 7).map((etf) => {
                const pVal = perfForHorizon(etf, perfHorizon);
                return (
                  <div key={etf.ticker} className="flex items-center gap-2.5">
                    <span className="w-16 font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                      {etf.ticker}
                    </span>
                    <div className="flex-1 h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${(pVal ?? 0) >= 0 ? 'bg-emerald-500' : 'bg-rose-500'}`}
                        style={{
                          width: `${Math.min(100, Math.max(4, (Math.abs(pVal ?? 0) / maxAbsCompare) * 100))}%`,
                        }}
                      />
                    </div>
                    <span className={`w-16 text-right font-semibold ${pctTextClass(pVal)}`}>
                      {fmtSignedPct(pVal)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Live ETF Rates Table */}
        {etfLoading && !etfData ? (
          <div className="py-8 text-center text-xs font-mono text-slate-400">
            Fetching live ETF market quotes, AUM, and historical returns from exchanges...
          </div>
        ) : etfError && (!etfData || etfData.etfs.length === 0) ? (
          <div className="py-6 text-center text-xs font-mono text-rose-500">{etfError}</div>
        ) : etfData && etfData.etfs.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[10.5px] text-slate-400 uppercase">
                  <th className="py-2 pr-3">ETF / Issuer</th>
                  <th className="py-2 px-2">Type</th>
                  <th className="py-2 px-2 text-right">Live Rate</th>
                  <th className="py-2 px-2 text-right">1D %</th>
                  <th className="py-2 px-2 text-right">1W %</th>
                  <th className="py-2 px-2 text-right">1M %</th>
                  <th className="py-2 px-2 text-right">3M %</th>
                  <th className="py-2 px-2 text-right">YTD %</th>
                  <th className="py-2 px-2 text-right">1Y %</th>
                  <th className="py-2 px-2">30D Trend</th>
                  <th className="py-2 px-2 text-right">AUM / Vol</th>
                  <th className="py-2 px-2 text-right">Fee</th>
                  <th className="py-2 pl-2 text-right">Chart</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {etfData.etfs.map((etf) => {
                  const isUp1m = (etf.perf1mPct ?? etf.perf1dPct ?? 0) >= 0;
                  const range52 =
                    etf.high52w != null && etf.low52w != null && etf.high52w > etf.low52w
                      ? Math.min(100, Math.max(0, ((etf.price - etf.low52w) / (etf.high52w - etf.low52w)) * 100))
                      : null;

                  return (
                    <tr
                      key={etf.ticker}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-900/50 transition-colors"
                    >
                      <td className="py-2.5 pr-3 font-sans">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                            {etf.ticker}
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                            {etf.exchange}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[210px]">
                          {etf.name} · {etf.issuer}
                        </div>
                        {range52 != null && (
                          <div className="mt-1 flex items-center gap-1.5 text-[9.5px] font-mono text-slate-400">
                            <span>{etf.low52w?.toFixed(2)}</span>
                            <div className="w-20 h-1 rounded-full bg-slate-200 dark:bg-slate-800 relative">
                              <div
                                className="absolute top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-blue-500"
                                style={{ left: `calc(${range52}% - 3px)` }}
                              />
                            </div>
                            <span>{etf.high52w?.toFixed(2)}</span>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-semibold ${
                            etf.etfType === 'Spot ETF'
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : etf.etfType === '2x Leveraged'
                                ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                          }`}
                        >
                          {etf.etfType}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        ${etf.price.toFixed(2)}
                        {etf.premiumDiscountPct != null && (
                          <div className="text-[9.5px] font-normal text-slate-400">
                            Prem {fmtSignedPct(etf.premiumDiscountPct)}
                          </div>
                        )}
                      </td>
                      <td className={`py-2.5 px-2 text-right font-semibold ${pctTextClass(etf.perf1dPct)}`}>
                        {fmtSignedPct(etf.perf1dPct)}
                      </td>
                      <td className={`py-2.5 px-2 text-right font-semibold ${pctTextClass(etf.perf1wPct)}`}>
                        {fmtSignedPct(etf.perf1wPct)}
                      </td>
                      <td className={`py-2.5 px-2 text-right font-semibold ${pctTextClass(etf.perf1mPct)}`}>
                        <div>{fmtSignedPct(etf.perf1mPct)}</div>
                        {etf.etfType === 'Spot ETF' &&
                          etf.perf1mPct != null &&
                          etfData?.benchmark?.perf1mPct != null && (
                            <div className="text-[9.5px] font-normal text-slate-400">
                              α {fmtSignedPct(etf.perf1mPct - etfData.benchmark.perf1mPct)}
                            </div>
                          )}
                      </td>
                      <td className={`py-2.5 px-2 text-right ${pctTextClass(etf.perf3mPct)}`}>
                        {fmtSignedPct(etf.perf3mPct)}
                      </td>
                      <td className={`py-2.5 px-2 text-right font-semibold ${pctTextClass(etf.perfYtdPct)}`}>
                        {fmtSignedPct(etf.perfYtdPct)}
                      </td>
                      <td className={`py-2.5 px-2 text-right ${pctTextClass(etf.perf1yPct)}`}>
                        {fmtSignedPct(etf.perf1yPct)}
                      </td>
                      <td className="py-2.5 px-2">
                        <SparklineSvg data={etf.sparkline} up={isUp1m} />
                      </td>
                      <td className="py-2.5 px-2 text-right whitespace-nowrap">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {etf.aumUsd ? fmtUsdBig(etf.aumUsd) : '—'}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Vol {etf.dollarVolume ? fmtUsdBig(etf.dollarVolume) : '—'}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-500">
                        {etf.expenseRatioPct != null ? `${etf.expenseRatioPct.toFixed(2)}%` : '—'}
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenChart(etf.ticker, 'yf')}
                          title={`Open ${etf.ticker} ETF Chart`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-blue-600 hover:text-white hover:border-blue-600 text-[10.5px] cursor-pointer transition-colors"
                        >
                          <BarChart3 className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-6 text-center text-xs font-mono text-slate-400">
            No live ETF quote returned for {baseAsset}.
          </div>
        )}
      </section>

      {/* ==================== BUSINESS INTELLIGENCE + MULTI-SOURCE TARGETS ==================== */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left 7 Cols: Business Model, Protocol Revenue, Tokenomics & Ecosystem */}
        <div className="xl:col-span-7 space-y-4">
          <section className="td-card p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-blue-500" />
                <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                  Business Model, Protocol &amp; Architecture
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {aiCooldownSec > 0 && (
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                    AI Cooldown ({aiCooldownSec}s)
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => loadAiIntelligence(cleanSym, coinName, livePrice, true)}
                  disabled={aiLoading || aiCooldownSec > 0}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className={`w-3 h-3 text-purple-500 ${aiLoading ? 'animate-pulse' : ''}`} />
                  <span>{aiLoading ? 'Researching...' : 'Update AI Brief'}</span>
                </button>
              </div>
            </div>

            {aiLoading && !aiIntel && (
              <div className="p-3 rounded-lg border border-blue-500/20 bg-blue-500/5 text-xs font-mono text-blue-600 dark:text-blue-400">
                Querying Google Search &amp; Gemini intelligence for live business model, institutional flow &amp; protocol architecture...
              </div>
            )}

            {aiError && (
              <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/5 text-xs text-amber-700 dark:text-amber-300 space-y-1">
                <div className="font-semibold">AI Intelligence Notice</div>
                <p>{aiError}</p>
                <p className="text-[10.5px] opacity-80">Showing verified CoinGecko fundamentals and on-chain protocol specs below.</p>
              </div>
            )}

            {/* 1. Executive Business Thesis */}
            {aiIntel?.intelligence?.businessSummary ? (
              <div className="p-3.5 rounded-lg bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-mono uppercase tracking-wider text-blue-600 dark:text-blue-400 font-bold">
                    1. Executive Business &amp; Economic Thesis
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400">
                    AI Grounded
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  {aiIntel.intelligence.businessSummary}
                </p>
                {aiIntel.intelligence.revenueAndFeeModel && (
                  <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800 space-y-1">
                    <span className="text-[10.5px] font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400 font-bold block">
                      2. Protocol Revenue &amp; Value Capture Model
                    </span>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {aiIntel.intelligence.revenueAndFeeModel}
                    </p>
                  </div>
                )}
                {aiIntel.intelligence.etfAndInstitutionalBrief && (
                  <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800 space-y-1">
                    <span className="text-[10.5px] font-mono uppercase tracking-wider text-purple-600 dark:text-purple-400 font-bold block">
                      3. Institutional &amp; ETF Capital Flow Catalyst
                    </span>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {aiIntel.intelligence.etfAndInstitutionalBrief}
                    </p>
                  </div>
                )}
              </div>
            ) : null}

            {/* 2. Protocol Architecture & Documentation */}
            {coinData?.description && (
              <div className="p-3.5 rounded-lg bg-slate-50/60 dark:bg-slate-900/40 border border-slate-200/70 dark:border-slate-800 space-y-2">
                <div className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 font-bold">
                  4. Protocol Technical Architecture &amp; Overview
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {showFullDesc || coinData.description.length <= 420
                    ? coinData.description
                    : `${coinData.description.slice(0, 420)}...`}
                </p>
                {coinData.description.length > 420 && (
                  <button
                    type="button"
                    onClick={() => setShowFullDesc(!showFullDesc)}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {showFullDesc ? 'Show less' : 'Read full architecture overview'}
                  </button>
                )}
              </div>
            )}

            {/* 3. Adoption Highlights & Risk Matrix */}
            {(aiIntel?.intelligence?.keyAdoptionHighlights?.length || aiIntel?.intelligence?.riskFactors?.length) ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {aiIntel.intelligence.keyAdoptionHighlights && aiIntel.intelligence.keyAdoptionHighlights.length > 0 && (
                  <div className="p-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 space-y-1.5">
                    <div className="text-[11px] font-mono font-bold text-emerald-600 dark:text-emerald-400 uppercase">
                      Ecosystem Growth Catalysts
                    </div>
                    <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      {aiIntel.intelligence.keyAdoptionHighlights.map((pt, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <span className="text-emerald-500 mt-0.5">•</span>
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {aiIntel.intelligence.riskFactors && aiIntel.intelligence.riskFactors.length > 0 && (
                  <div className="p-3 rounded-lg border border-rose-500/20 bg-rose-500/5 space-y-1.5">
                    <div className="text-[11px] font-mono font-bold text-rose-600 dark:text-rose-400 uppercase flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      Structural Risk Matrix
                    </div>
                    <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                      {aiIntel.intelligence.riskFactors.map((rk, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <span className="text-rose-500 mt-0.5">•</span>
                          <span>{rk}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : null}

            {/* Categories / Sectors */}
            {coinData?.categories && coinData.categories.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] font-mono text-slate-400 mr-1">Sectors:</span>
                {coinData.categories.map((cat) => (
                  <span
                    key={cat}
                    className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-medium"
                  >
                    {cat}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Tokenomics, Developer & Network Health */}
          <section className="td-card p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Coins className="w-4 h-4 text-purple-500" />
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                Tokenomics, Supply &amp; Developer Telemetry
              </h2>
            </div>

            {supplyPct != null && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-slate-500">Circulating vs Total/Max Supply</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    {supplyPct.toFixed(1)}% Issued
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full bg-purple-600 rounded-full" style={{ width: `${supplyPct}%` }} />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono">
              <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="text-[10px] text-slate-400">Max Supply</div>
                <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {coinData?.market?.maxSupply ? fmtSupply(coinData.market.maxSupply, baseAsset) : 'Uncapped'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="text-[10px] text-slate-400">Consensus / Algo</div>
                <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                  {coinData?.hashingAlgorithm || 'PoS / Protocol'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="text-[10px] text-slate-400">Genesis Date</div>
                <div className="font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {coinData?.genesisDate || '—'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="text-[10px] text-slate-400">Community Bullish</div>
                <div className="font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {coinData?.sentiment?.upPct != null ? `${coinData.sentiment.upPct.toFixed(0)}% Up` : '—'}
                </div>
              </div>
            </div>

            {(coinData?.developer?.stars || coinData?.developer?.commits4w) && (
              <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs font-mono text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1">
                  <GitBranch className="w-3.5 h-3.5 text-slate-400" />
                  GitHub Stars: <strong>{coinData.developer.stars?.toLocaleString() ?? '—'}</strong>
                </span>
                <span>
                  Forks: <strong>{coinData.developer.forks?.toLocaleString() ?? '—'}</strong>
                </span>
                <span>
                  4W Commits: <strong>{coinData.developer.commits4w?.toLocaleString() ?? '—'}</strong>
                </span>
              </div>
            )}

            {/* Official Links */}
            {coinData?.links && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                {coinData.links.homepage && (
                  <a
                    href={coinData.links.homepage}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <Globe className="w-3 h-3 text-blue-500" />
                    Website
                    <ExternalLink className="w-3 h-3 opacity-60" />
                  </a>
                )}
                {coinData.links.whitepaper && (
                  <a
                    href={coinData.links.whitepaper}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <BookOpen className="w-3 h-3 text-purple-500" />
                    Whitepaper
                    <ExternalLink className="w-3 h-3 opacity-60" />
                  </a>
                )}
                {coinData.links.explorer && (
                  <a
                    href={coinData.links.explorer}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <Layers className="w-3 h-3 text-emerald-500" />
                    Explorer
                    <ExternalLink className="w-3 h-3 opacity-60" />
                  </a>
                )}
                {coinData.links.github && (
                  <a
                    href={coinData.links.github}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <Cpu className="w-3 h-3 text-slate-500" />
                    GitHub
                    <ExternalLink className="w-3 h-3 opacity-60" />
                  </a>
                )}
                {coinData.links.twitter && (
                  <a
                    href={coinData.links.twitter}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <ArrowUpRight className="w-3 h-3 text-sky-500" />
                    X / Twitter
                    <ExternalLink className="w-3 h-3 opacity-60" />
                  </a>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Right 5 Cols: Multi-Source Price Targets & Technical Quant Targets */}
        <div className="xl:col-span-5 space-y-4">
          <section className="td-card p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4 text-emerald-500" />
                <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                  Price Targets from Various Sources
                </h2>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold">
                {webTargets.length + techTargets.length} Signals
              </span>
            </div>

            {/* Consensus Target Range Meter */}
            {targetSpectrum && livePrice != null && (
              <div className="p-3 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 space-y-2 font-mono text-xs">
                <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                  <span>Bear: {fp(targetSpectrum.bear)}</span>
                  <span className="font-bold text-blue-600 dark:text-blue-400">
                    Base: {fp(targetSpectrum.base)}
                  </span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    Bull: {fp(targetSpectrum.bull)}
                  </span>
                </div>
                <div className="relative h-2 rounded-full bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-500">
                  <div
                    className="absolute top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white border-2 border-slate-900 shadow"
                    style={{
                      left: `calc(${Math.min(
                        98,
                        Math.max(
                          2,
                          ((livePrice - targetSpectrum.bear) /
                            Math.max(1e-9, targetSpectrum.bull - targetSpectrum.bear)) *
                            100
                        )
                      )}% - 5px)`,
                    }}
                    title={`Live Price: ${fp(livePrice)}`}
                  />
                </div>
                <div className="text-[10px] text-center text-slate-400">
                  Current Price ({fp(livePrice)}) vs Collected Source Range
                </div>
              </div>
            )}

            {/* Web-Collected Institutional, Analyst & Research Targets */}
            {webTargets.length > 0 && (
              <div className="space-y-2.5">
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                  Institutional, Analyst &amp; Web Research Targets
                </div>
                {webTargets.map((t, idx) => {
                  const targetNum = Number(t.targetPrice);
                  const upside =
                    livePrice && livePrice > 0 ? ((targetNum - livePrice) / livePrice) * 100 : null;
                  const isBull = t.bias === 'BULLISH' || (upside != null && upside >= 0);

                  return (
                    <div
                      key={idx}
                      className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 dark:text-slate-100">{t.source}</span>
                        <span className="px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 font-mono text-[9.5px] shrink-0">
                          {t.sourceType}
                        </span>
                      </div>

                      <div className="flex items-center justify-between font-mono">
                        <div>
                          <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            {fp(targetNum)}
                          </span>
                          {t.targetRange && (
                            <span className="ml-1.5 text-[10px] text-slate-400">({t.targetRange})</span>
                          )}
                        </div>
                        <div className="text-right">
                          {upside != null && (
                            <span className={`font-bold ${isBull ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                              {fmtSignedPct(upside, 1)}
                            </span>
                          )}
                          <span className="ml-1.5 text-[10px] text-slate-400">· {t.horizon}</span>
                        </div>
                      </div>

                      {t.rationale && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                          {t.rationale}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Quantitative Technical Targets (Real Computed Levels) */}
            {techTargets.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-blue-500" />
                  Live Exchange Technical &amp; Fib Targets
                </div>
                <div className="space-y-1.5 font-mono text-xs">
                  {techTargets.map((tt, idx) => {
                    const diffPct = livePrice && livePrice > 0 ? ((tt.price - livePrice) / livePrice) * 100 : null;
                    return (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-slate-200/60 dark:border-slate-800 bg-white/60 dark:bg-slate-950/40"
                      >
                        <div className="min-w-0">
                          <div className="font-sans font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {tt.label}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {tt.method} · {tt.horizon}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{fp(tt.price)}</div>
                          {diffPct != null && (
                            <div className={`text-[10.5px] font-semibold ${pctTextClass(diffPct)}`}>
                              {fmtSignedPct(diffPct, 1)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Verified Google Search Sources */}
            {aiIntel?.groundingSources && aiIntel.groundingSources.length > 0 && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="text-[10.5px] font-mono uppercase tracking-wider text-slate-400">
                  Verified Web Sources
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {aiIntel.groundingSources.slice(0, 6).map((gs, i) => (
                    <a
                      key={i}
                      href={gs.uri}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-blue-600 hover:text-white text-[10.5px] text-slate-600 dark:text-slate-300 transition-colors max-w-[200px] truncate"
                    >
                      <span className="truncate">{gs.title}</span>
                      <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
