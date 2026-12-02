import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, RefreshCw, ShieldAlert, TrendingDown, TrendingUp } from 'lucide-react';
import { PageSheetTable } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { fmtCoinPrice, istStamp, usdCompact } from '../utils/format';
import { OptionStrategyBuilder } from './OptionStrategyBuilder';
import type { OptionLegInput } from '../utils/optionPayoff';

type OptionVenueId = 'deribit' | 'deribit-usdc' | 'bybit' | 'binance';

interface UnifiedOptionContract {
  instrument_name: string;
  strike: number;
  expiration_timestamp: number;
  option_type: 'call' | 'put';
  bid_price?: number;
  ask_price?: number;
  mark_price?: number;
  mark_iv?: number;
  open_interest?: number;
  volume?: number;
  underlying_price?: number;
  delta?: number;
}

interface OptionSymbolCatalogEntry {
  symbol: string;
  displaySymbol: string;
  venues: OptionVenueId[];
}

interface OptionChainViewProps {
  underlying: string;
  onChangeUnderlying: (u: string) => void;
  onToast: (msg: string) => void;
}

interface ChainRow {
  strike: number;
  call?: UnifiedOptionContract;
  put?: UnifiedOptionContract;
  callOi: number;
  putOi: number;
  callVol: number;
  putVol: number;
}

interface ChainAnalytics {
  totalCallOi: number;
  totalPutOi: number;
  totalCallVol: number;
  totalPutVol: number;
  oiPcr: number | null;
  volPcr: number | null;
  sentiment: string;
  maxCallOi: number;
  secondCallOi: number;
  maxCallStrike: number | null;
  secondCallStrike: number | null;
  maxPutOi: number;
  secondPutOi: number;
  maxPutStrike: number | null;
  secondPutStrike: number | null;
  atmStrike: number | null;
  atmIv: number | null;
  callSkewIv: number | null;
  putSkewIv: number | null;
  ivSkew: number | null;
  expMoveUsd: number | null;
  expMovePct: number | null;
  maxPainStrike: number | null;
  payoffCurve: { strike: number; callPayout: number; putPayout: number; totalPayout: number }[];
  totalNotionalOiUsd: number | null;
}

const DEFAULT_SYMBOLS: OptionSymbolCatalogEntry[] = [
  { symbol: 'BTC', displaySymbol: 'BTC', venues: ['deribit', 'bybit', 'binance'] },
  { symbol: 'ETH', displaySymbol: 'ETH', venues: ['deribit', 'bybit', 'binance'] },
  { symbol: 'XAUT', displaySymbol: 'XAUTUSDT', venues: ['bybit'] },
  { symbol: 'SOL', displaySymbol: 'SOL', venues: ['bybit', 'deribit-usdc', 'binance'] },
  { symbol: 'XRP', displaySymbol: 'XRP', venues: ['bybit', 'deribit-usdc', 'binance'] },
  { symbol: 'BNB', displaySymbol: 'BNB', venues: ['binance'] },
  { symbol: 'DOGE', displaySymbol: 'DOGE', venues: ['bybit', 'binance'] },
  { symbol: 'AVAX', displaySymbol: 'AVAX', venues: ['deribit-usdc'] },
];

const VENUE_SHORT: Record<OptionVenueId, string> = {
  deribit: 'Deribit',
  'deribit-usdc': 'Deribit USDC',
  bybit: 'Bybit USDT',
  binance: 'Binance USDT',
};

const optPx = (v: number | undefined, quoteType: 'linear' | 'inverse') => {
  if (v == null || !Number.isFinite(v) || v <= 0) return '—';
  if (quoteType === 'linear') {
    if (v >= 100) return `$${v.toFixed(1)}`;
    if (v >= 1) return `$${v.toFixed(2)}`;
    return `$${v.toFixed(4)}`;
  }
  return v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
};
const optIv = (v?: number) => (v == null || !Number.isFinite(v) || v <= 0 ? '—' : v.toFixed(1) + '%');
const optOi = (v?: number) =>
  v == null || !Number.isFinite(v) ? '—' : v.toLocaleString(undefined, { maximumFractionDigits: 2 });

export const OptionChainView: React.FC<OptionChainViewProps> = ({
  underlying,
  onChangeUnderlying,
  onToast,
}) => {
  const [catalog, setCatalog] = useState<OptionSymbolCatalogEntry[]>(DEFAULT_SYMBOLS);
  const [inputUnder, setInputUnder] = useState(underlying || 'BTC');
  const [selectedVenue, setSelectedVenue] = useState<'auto' | OptionVenueId>('auto');
  const [activeVenue, setActiveVenue] = useState<OptionVenueId>('deribit');
  const [venueLabel, setVenueLabel] = useState('Deribit (Coin-Settled)');
  const [availableVenues, setAvailableVenues] = useState<OptionVenueId[]>(['deribit']);
  const [quoteType, setQuoteType] = useState<'linear' | 'inverse'>('inverse');
  const [quoteAsset, setQuoteAsset] = useState('BTC');
  const [displaySymbol, setDisplaySymbol] = useState(underlying || 'BTC');

  const [expiries, setExpiries] = useState<number[]>([]);
  const [selectedExpiry, setSelectedExpiry] = useState<number | ''>('');
  const [contracts, setContracts] = useState<UnifiedOptionContract[]>([]);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('Loading available crypto option chains…');
  const [fetchedAt, setFetchedAt] = useState(0);

  // View controls
  const [strikeScope, setStrikeScope] = useState<'near' | 'all'>('near');
  const [hideEmptyOi, setHideEmptyOi] = useState(false);
  const [rightChartTab, setRightChartTab] = useState<'iv' | 'pain'>('iv');
  const [hoverOiIdx, setHoverOiIdx] = useState<number | null>(null);
  const [hoverRightIdx, setHoverRightIdx] = useState<number | null>(null);
  const [strategyLegs, setStrategyLegs] = useState<OptionLegInput[]>([]);

  const reqTokRef = useRef(0);

  useEffect(() => {
    setInputUnder(underlying || 'BTC');
  }, [underlying]);

  // Discover all available crypto option symbols across Bybit, Deribit & Binance
  useEffect(() => {
    let alive = true;
    fetch('/api/crypto-options/symbols')
      .then((r) => r.json())
      .then((j) => {
        if (!alive || !j.ok || !Array.isArray(j.symbols) || !j.symbols.length) return;
        setCatalog(j.symbols);
      })
      .catch(() => {
        // fallback defaults already seeded
      });
    return () => {
      alive = false;
    };
  }, []);

  const load = useCallback(
    async (targetUnder: string, venuePref: 'auto' | OptionVenueId = 'auto', bypass = false) => {
      const clean = targetUnder.trim().toUpperCase();
      if (!/^[A-Z0-9_-]{2,16}$/.test(clean)) {
        onToast('Enter a valid crypto option ticker (e.g. BTC, ETH, XAUTUSDT, SOL, XRP, BNB).');
        return;
      }
      const tok = ++reqTokRef.current;
      setLoading(true);
      setStatus(`Loading ${clean} option chain…`);
      try {
        const res = await fetch(
          `/api/crypto-options?symbol=${encodeURIComponent(clean)}&venue=${venuePref}${
            bypass ? '&refresh=1' : ''
          }`
        );
        const json = await res.json();
        if (tok !== reqTokRef.current) return;
        if (!res.ok || !json.ok) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }

        const list = (json.contracts || []) as UnifiedOptionContract[];
        const exps = [...new Set(list.map((x) => Number(x.expiration_timestamp)))].sort(
          (a, b) => a - b
        );
        setContracts(list);
        setExpiries(exps);
        setFetchedAt(json.fetchedAt || Date.now());
        setActiveVenue(json.venue || 'deribit');
        setVenueLabel(json.venueLabel || VENUE_SHORT[json.venue as OptionVenueId] || 'Options');
        setAvailableVenues(json.availableVenues || [json.venue || 'deribit']);
        setQuoteType(json.quoteType === 'linear' ? 'linear' : 'inverse');
        setQuoteAsset(json.quoteAsset || clean);
        setDisplaySymbol(json.displaySymbol || clean);

        if (!exps.length) {
          setSelectedExpiry('');
          setStatus(`No active options found for ${clean} on ${json.venueLabel || 'selected venue'}.`);
        } else {
          setSelectedExpiry((prev) =>
            typeof prev === 'number' && exps.includes(prev) ? prev : exps[0]
          );
          setStatus(
            `${list.length} active contracts · ${json.venueLabel || json.venue} · nearest expiry selected`
          );
        }
      } catch (e) {
        if (tok !== reqTokRef.current) return;
        setContracts([]);
        setExpiries([]);
        setStatus(
          `Options unavailable: ${e instanceof Error ? e.message : 'network error'}`
        );
      } finally {
        if (tok === reqTokRef.current) setLoading(false);
      }
    },
    [onToast]
  );

  useEffect(() => {
    load(underlying || 'BTC', selectedVenue);
  }, [underlying, selectedVenue, load]);

  useEffect(() => {
    setStrategyLegs([]);
  }, [underlying, selectedExpiry, activeVenue]);

  const chain = useMemo(() => {
    if (!selectedExpiry) {
      return { rows: [] as ChainRow[], underlyingPrice: null as number | null, count: 0 };
    }
    const options = contracts.filter(
      (x) => Number(x.expiration_timestamp) === Number(selectedExpiry)
    );
    const strikes = [...new Set(options.map((x) => Number(x.strike)))].sort((a, b) => a - b);
    const byStrike = new Map<
      number,
      { call?: UnifiedOptionContract; put?: UnifiedOptionContract }
    >();
    options.forEach((x) => {
      const k = Number(x.strike);
      const cur = byStrike.get(k) || {};
      cur[x.option_type === 'call' ? 'call' : 'put'] = x;
      byStrike.set(k, cur);
    });
    const underlyingPrice =
      options
        .map((o) => o.underlying_price)
        .find((v) => v != null && Number.isFinite(v) && v > 0) ?? null;

    const rows: ChainRow[] = strikes.map((k) => {
      const pair = byStrike.get(k) || {};
      return {
        strike: k,
        call: pair.call,
        put: pair.put,
        callOi: Number(pair.call?.open_interest) || 0,
        putOi: Number(pair.put?.open_interest) || 0,
        callVol: Number(pair.call?.volume) || 0,
        putVol: Number(pair.put?.volume) || 0,
      };
    });

    return {
      rows,
      underlyingPrice,
      count: options.length,
    };
  }, [contracts, selectedExpiry]);

  // Comprehensive analytics on the selected expiry
  const analytics = useMemo<ChainAnalytics>(() => {
    const rows = chain.rows;
    const spot = chain.underlyingPrice;

    let totalCallOi = 0;
    let totalPutOi = 0;
    let totalCallVol = 0;
    let totalPutVol = 0;

    for (const r of rows) {
      totalCallOi += r.callOi;
      totalPutOi += r.putOi;
      totalCallVol += r.callVol;
      totalPutVol += r.putVol;
    }

    const sortedCalls = [...rows]
      .filter((r) => r.callOi > 0)
      .sort((a, b) => b.callOi - a.callOi);
    const sortedPuts = [...rows]
      .filter((r) => r.putOi > 0)
      .sort((a, b) => b.putOi - a.putOi);

    const maxCallOi = sortedCalls[0]?.callOi || 0;
    const secondCallOi = sortedCalls[1]?.callOi || 0;
    const maxCallStrike = sortedCalls[0]?.strike ?? null;
    const secondCallStrike = sortedCalls[1]?.strike ?? null;

    const maxPutOi = sortedPuts[0]?.putOi || 0;
    const secondPutOi = sortedPuts[1]?.putOi || 0;
    const maxPutStrike = sortedPuts[0]?.strike ?? null;
    const secondPutStrike = sortedPuts[1]?.strike ?? null;

    const oiPcr = totalCallOi > 0 ? totalPutOi / totalCallOi : null;
    const volPcr = totalCallVol > 0 ? totalPutVol / totalCallVol : null;

    let sentiment = 'Balanced / Neutral';
    if (oiPcr != null) {
      if (oiPcr >= 1.25) sentiment = 'Heavy Put Support / Hedging';
      else if (oiPcr >= 0.95) sentiment = 'Balanced Positioning';
      else if (oiPcr >= 0.65) sentiment = 'Moderate Call Tilt';
      else sentiment = 'Heavy Call Overhang';
    }

    let atmRow: ChainRow | null = null;
    if (spot != null && rows.length) {
      let bestDist = Infinity;
      for (const r of rows) {
        const d = Math.abs(r.strike - spot);
        if (d < bestDist) {
          bestDist = d;
          atmRow = r;
        }
      }
    }

    const atmStrike = atmRow?.strike ?? null;
    const atmIvs = [atmRow?.call?.mark_iv, atmRow?.put?.mark_iv].filter(
      (v): v is number => v != null && Number.isFinite(v) && v > 0
    );
    const atmIv = atmIvs.length ? atmIvs.reduce((a, b) => a + b, 0) / atmIvs.length : null;

    let callIvSum = 0;
    let callIvN = 0;
    let putIvSum = 0;
    let putIvN = 0;
    if (spot != null) {
      for (const r of rows) {
        if (r.strike > spot && r.strike <= spot * 1.25 && r.call?.mark_iv && r.call.mark_iv > 0) {
          callIvSum += r.call.mark_iv;
          callIvN++;
        }
        if (r.strike < spot && r.strike >= spot * 0.75 && r.put?.mark_iv && r.put.mark_iv > 0) {
          putIvSum += r.put.mark_iv;
          putIvN++;
        }
      }
    }
    const callSkewIv = callIvN > 0 ? callIvSum / callIvN : null;
    const putSkewIv = putIvN > 0 ? putIvSum / putIvN : null;
    const ivSkew = callSkewIv != null && putSkewIv != null ? putSkewIv - callSkewIv : null;

    // Expected Move (Linear quotes are already in USD/USDT; Inverse quotes are in coin units)
    let expMoveUsd: number | null = null;
    let expMovePct: number | null = null;
    if (spot != null && spot > 0) {
      const cMark = atmRow?.call?.mark_price;
      const pMark = atmRow?.put?.mark_price;
      if (cMark != null && pMark != null && cMark > 0 && pMark > 0) {
        const straddleUsd = quoteType === 'linear' ? cMark + pMark : (cMark + pMark) * spot;
        expMoveUsd = straddleUsd * 0.85;
        expMovePct = (expMoveUsd / spot) * 100;
      } else if (atmIv != null && selectedExpiry) {
        const yrs = Math.max(1 / 365, (Number(selectedExpiry) - Date.now()) / (365 * 86400_000));
        expMoveUsd = spot * (atmIv / 100) * Math.sqrt(yrs);
        expMovePct = (expMoveUsd / spot) * 100;
      }
    }

    const payoffCurve = rows.map((candidate) => {
      const k = candidate.strike;
      let callPayout = 0;
      let putPayout = 0;
      for (const r of rows) {
        if (r.callOi > 0 && k > r.strike) callPayout += (k - r.strike) * r.callOi;
        if (r.putOi > 0 && k < r.strike) putPayout += (r.strike - k) * r.putOi;
      }
      return {
        strike: k,
        callPayout,
        putPayout,
        totalPayout: callPayout + putPayout,
      };
    });

    let maxPainStrike: number | null = null;
    if (payoffCurve.length && totalCallOi + totalPutOi > 0) {
      let minPain = Infinity;
      for (const pt of payoffCurve) {
        if (pt.totalPayout < minPain) {
          minPain = pt.totalPayout;
          maxPainStrike = pt.strike;
        }
      }
    }

    const totalNotionalOiUsd =
      spot != null && spot > 0 ? (totalCallOi + totalPutOi) * spot : null;

    return {
      totalCallOi,
      totalPutOi,
      totalCallVol,
      totalPutVol,
      oiPcr,
      volPcr,
      sentiment,
      maxCallOi,
      secondCallOi,
      maxCallStrike,
      secondCallStrike,
      maxPutOi,
      secondPutOi,
      maxPutStrike,
      secondPutStrike,
      atmStrike,
      atmIv,
      callSkewIv,
      putSkewIv,
      ivSkew,
      expMoveUsd,
      expMovePct,
      maxPainStrike,
      payoffCurve,
      totalNotionalOiUsd,
    };
  }, [chain, selectedExpiry, quoteType]);

  const optionsSheetTables = useMemo<PageSheetTable[]>(() => {
    const expIso = selectedExpiry ? new Date(Number(selectedExpiry)).toISOString().slice(0, 10) : '';
    return [
      {
        tabName: 'Crypto - Options Chain',
        description: `${displaySymbol} options (${venueLabel}, expiry ${expIso || 'auto'})`,
        headers: [
          'Underlying',
          'Venue',
          'Expiry',
          'Spot',
          'Strike',
          'CallMark',
          'CallIV',
          'CallOI',
          'CallVol',
          'CallDelta',
          'PutMark',
          'PutIV',
          'PutOI',
          'PutVol',
          'PutDelta',
        ],
        rows: chain.rows.map((r) => [
          displaySymbol,
          venueLabel,
          expIso,
          chain.underlyingPrice ?? '',
          r.strike,
          r.call?.mark_price ?? '',
          r.call?.mark_iv ?? '',
          r.callOi,
          r.callVol,
          r.call?.delta ?? '',
          r.put?.mark_price ?? '',
          r.put?.mark_iv ?? '',
          r.putOi,
          r.putVol,
          r.put?.delta ?? '',
        ]),
      },
    ];
  }, [chain, displaySymbol, venueLabel, selectedExpiry]);

  usePublishPageSheet('options', optionsSheetTables);

  const displayRows = useMemo(() => {
    let rows = chain.rows;
    if (hideEmptyOi) {
      rows = rows.filter((r) => r.callOi > 0 || r.putOi > 0);
    }
    if (strikeScope === 'near' && rows.length > 31 && chain.underlyingPrice != null) {
      const spot = chain.underlyingPrice;
      let atmIdx = 0;
      let minDist = Infinity;
      rows.forEach((r, idx) => {
        const d = Math.abs(r.strike - spot);
        if (d < minDist) {
          minDist = d;
          atmIdx = idx;
        }
      });
      const start = Math.max(0, atmIdx - 15);
      const end = Math.min(rows.length, atmIdx + 16);
      return rows.slice(start, end);
    }
    return rows;
  }, [chain.rows, chain.underlyingPrice, strikeScope, hideEmptyOi]);

  const chartRows = useMemo(() => {
    const active = displayRows.filter(
      (r) => r.callOi > 0 || r.putOi > 0 || r.call?.mark_iv || r.put?.mark_iv
    );
    if (active.length <= 36) return active;
    const step = Math.ceil(active.length / 36);
    return active.filter(
      (r, idx) =>
        idx % step === 0 ||
        r.strike === analytics.maxCallStrike ||
        r.strike === analytics.maxPutStrike ||
        r.strike === analytics.maxPainStrike ||
        r.strike === analytics.atmStrike
    );
  }, [
    displayRows,
    analytics.maxCallStrike,
    analytics.maxPutStrike,
    analytics.maxPainStrike,
    analytics.atmStrike,
  ]);

  const spot = chain.underlyingPrice;
  const maxChartOi = Math.max(1, ...chartRows.map((r) => Math.max(r.callOi, r.putOi)));

  const painRows = useMemo(() => {
    const allowed = new Set(chartRows.map((r) => r.strike));
    return analytics.payoffCurve.filter((p) => allowed.has(p.strike));
  }, [analytics.payoffCurve, chartRows]);

  const ivValues = chartRows
    .flatMap((r) => [r.call?.mark_iv, r.put?.mark_iv])
    .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
  const minIv = ivValues.length ? Math.max(0, Math.floor(Math.min(...ivValues) - 4)) : 20;
  const maxIv = ivValues.length ? Math.ceil(Math.max(...ivValues) + 4) : 100;

  const maxPainVal = Math.max(1, ...painRows.map((p) => p.totalPayout));

  const callOiPct =
    analytics.totalCallOi + analytics.totalPutOi > 0
      ? (analytics.totalCallOi / (analytics.totalCallOi + analytics.totalPutOi)) * 100
      : 50;

  const maxPainDistPct =
    spot != null && spot > 0 && analytics.maxPainStrike != null
      ? ((analytics.maxPainStrike - spot) / spot) * 100
      : null;

  const cleanActiveBase = inputUnder
    .trim()
    .toUpperCase()
    .replace(/(?:_USDC|_USDT|-USD|-USDT|USDT|USDC|USD)$/, '');

  const selectSymbol = (entry: OptionSymbolCatalogEntry) => {
    setSelectedVenue('auto');
    setInputUnder(entry.displaySymbol);
    onChangeUnderlying(entry.displaySymbol);
    load(entry.displaySymbol, 'auto');
  };

  return (
    <div className="space-y-4">
      {/* Header & Multi-Exchange Symbol Selector Bar */}
      <section className="td-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Crypto Option Chain
            </h2>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
              {venueLabel}
            </span>
          </div>
          <span className="text-[11px] font-mono text-slate-400">{status}</span>
        </div>

        {/* All Discovered Crypto Option Symbols (incl. XAUTUSDT) */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-mono text-slate-400 mr-1">Available symbols:</span>
          {catalog.map((item) => {
            const isActive = cleanActiveBase === item.symbol;
            return (
              <button
                key={item.symbol}
                type="button"
                onClick={() => selectSymbol(item)}
                title={`Venues: ${item.venues.map((v) => VENUE_SHORT[v]).join(', ')}`}
                className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {item.displaySymbol}
              </button>
            );
          })}
        </div>

        {/* Input, Venue, Expiry & Refresh Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={inputUnder}
              onChange={(e) => setInputUnder(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const v = inputUnder.trim().toUpperCase();
                  setSelectedVenue('auto');
                  onChangeUnderlying(v);
                  load(v, 'auto');
                }
              }}
              placeholder="BTC, XAUTUSDT, SOL…"
              className="w-28 px-2.5 py-1.5 text-xs font-mono font-bold uppercase rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            />
            <select
              value={selectedVenue}
              onChange={(e) => {
                const nextV = e.target.value as 'auto' | OptionVenueId;
                setSelectedVenue(nextV);
              }}
              className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              title="Switch option exchange venue"
            >
              <option value="auto">Auto ({VENUE_SHORT[activeVenue]})</option>
              {availableVenues.map((v) => (
                <option key={v} value={v}>
                  {VENUE_SHORT[v]}
                </option>
              ))}
            </select>
            <select
              value={selectedExpiry}
              onChange={(e) => setSelectedExpiry(e.target.value ? Number(e.target.value) : '')}
              className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            >
              {expiries.length ? (
                expiries.map((t, i) => (
                  <option key={t} value={t}>
                    {i === 0 ? 'Nearest · ' : ''}
                    {istStamp(t)}
                  </option>
                ))
              ) : (
                <option value="">No active expiry</option>
              )}
            </select>
            <button
              type="button"
              onClick={() => {
                const v = inputUnder.trim().toUpperCase();
                onChangeUnderlying(v);
                load(v, selectedVenue, true);
              }}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {selectedExpiry && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-600 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 pt-2.5">
            <div className="flex flex-wrap items-center gap-4">
              <span>
                <b>{displaySymbol}</b> · quote <b>{quoteAsset}</b> · expiry{' '}
                {istStamp(Number(selectedExpiry))}
              </span>
              <span>
                {chain.rows.length} strikes · {chain.count} contracts
              </span>
              {spot != null && (
                <span className="font-semibold text-blue-600 dark:text-blue-400">
                  Spot {fmtCoinPrice(spot)}
                </span>
              )}
              {fetchedAt > 0 && <span className="text-slate-400">Fetched {istStamp(fetchedAt)}</span>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setStrikeScope('near')}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    strikeScope === 'near'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Near Spot (±15)
                </button>
                <button
                  type="button"
                  onClick={() => setStrikeScope('all')}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    strikeScope === 'all'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  All Strikes
                </button>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer select-none text-slate-500 dark:text-slate-400">
                <input
                  type="checkbox"
                  checked={hideEmptyOi}
                  onChange={(e) => setHideEmptyOi(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-700"
                />
                <span>Hide 0 OI</span>
              </label>
            </div>
          </div>
        )}
      </section>

      {/* Option Chain Analytics Cards */}
      {selectedExpiry && chain.rows.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {/* Card 1: Put / Call Ratio & OI Split */}
          <section className="td-card p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Put / Call Ratio (OI)
              </span>
              <BarChart3 className="w-4 h-4 text-blue-500 shrink-0" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {analytics.oiPcr != null ? analytics.oiPcr.toFixed(2) : '—'}
              </div>
              <span
                className={`text-[11px] font-medium ${
                  analytics.oiPcr == null
                    ? 'text-slate-400'
                    : analytics.oiPcr >= 1.15
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : analytics.oiPcr <= 0.75
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {analytics.sentiment}
              </span>
            </div>
            <div className="h-2 rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800">
              <div
                className="bg-emerald-500 h-full transition-all"
                style={{ width: `${callOiPct}%` }}
                title={`Call OI: ${optOi(analytics.totalCallOi)}`}
              />
              <div
                className="bg-rose-500 h-full transition-all"
                style={{ width: `${100 - callOiPct}%` }}
                title={`Put OI: ${optOi(analytics.totalPutOi)}`}
              />
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] font-mono pt-1 border-t border-slate-100 dark:border-slate-800/80">
              <div>
                <div className="text-slate-400">Call OI</div>
                <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                  {optOi(analytics.totalCallOi)} ({Math.round(callOiPct)}%)
                </div>
              </div>
              <div className="text-right">
                <div className="text-slate-400">Put OI</div>
                <div className="font-semibold text-rose-600 dark:text-rose-400">
                  {optOi(analytics.totalPutOi)} ({Math.round(100 - callOiPct)}%)
                </div>
              </div>
            </div>
          </section>

          {/* Card 2: Highest OI Walls (Call Resistance & Put Support) */}
          <section className="td-card p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Highest OI Walls
              </span>
              <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                <div className="text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                  Call Wall (#1 Res)
                </div>
                <div className="font-mono text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {analytics.maxCallStrike != null
                    ? analytics.maxCallStrike.toLocaleString()
                    : '—'}
                </div>
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  OI {optOi(analytics.maxCallOi)}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/20">
                <div className="text-[10px] font-semibold uppercase text-rose-700 dark:text-rose-300">
                  Put Wall (#1 Sup)
                </div>
                <div className="font-mono text-base font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                  {analytics.maxPutStrike != null
                    ? analytics.maxPutStrike.toLocaleString()
                    : '—'}
                </div>
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  OI {optOi(analytics.maxPutOi)}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800/80">
              <span>#2 C: {analytics.secondCallStrike?.toLocaleString() || '—'}</span>
              <span>#2 P: {analytics.secondPutStrike?.toLocaleString() || '—'}</span>
            </div>
          </section>

          {/* Card 3: Max Pain & Expected Move */}
          <section className="td-card p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Max Pain & Expected Move
              </span>
              {maxPainDistPct != null && maxPainDistPct >= 0 ? (
                <TrendingUp className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <TrendingDown className="w-4 h-4 text-rose-500 shrink-0" />
              )}
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <div className="text-[10px] text-slate-400 uppercase">Max Pain</div>
                <div className="font-mono text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                  {analytics.maxPainStrike != null
                    ? analytics.maxPainStrike.toLocaleString()
                    : '—'}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-400 uppercase">vs Spot</div>
                <div
                  className={`font-mono text-sm font-semibold tabular-nums ${
                    maxPainDistPct == null
                      ? 'text-slate-400'
                      : maxPainDistPct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {maxPainDistPct != null
                    ? `${maxPainDistPct >= 0 ? '+' : ''}${maxPainDistPct.toFixed(2)}%`
                    : '—'}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] font-mono pt-1 border-t border-slate-100 dark:border-slate-800/80">
              <div>
                <div className="text-slate-400">ATM Strike</div>
                <div className="font-semibold text-blue-600 dark:text-blue-400">
                  {analytics.atmStrike != null ? analytics.atmStrike.toLocaleString() : '—'}
                </div>
              </div>
              <div className="text-right">
                <div className="text-slate-400">Implied Move</div>
                <div className="font-semibold text-slate-800 dark:text-slate-100">
                  {analytics.expMoveUsd != null && analytics.expMovePct != null
                    ? `±${usdCompact(analytics.expMoveUsd)} (${analytics.expMovePct.toFixed(1)}%)`
                    : '—'}
                </div>
              </div>
            </div>
          </section>

          {/* Card 4: IV Regime & Notional Exposure */}
          <section className="td-card p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                IV Skew & Notional OI
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                ATM {optIv(analytics.atmIv ?? undefined)}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <div className="text-[10px] text-slate-400 uppercase">Total Notional OI</div>
                <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {analytics.totalNotionalOiUsd != null
                    ? usdCompact(analytics.totalNotionalOiUsd)
                    : '—'}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-400 uppercase">Put–Call Skew</div>
                <div
                  className={`font-mono text-sm font-semibold tabular-nums ${
                    analytics.ivSkew == null
                      ? 'text-slate-400'
                      : analytics.ivSkew > 1.5
                        ? 'text-rose-600 dark:text-rose-400'
                        : analytics.ivSkew < -1.5
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {analytics.ivSkew != null
                    ? `${analytics.ivSkew >= 0 ? '+' : ''}${analytics.ivSkew.toFixed(1)}%`
                    : '—'}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] font-mono pt-1 border-t border-slate-100 dark:border-slate-800/80">
              <div>
                <div className="text-slate-400">24h Vol (C/P)</div>
                <div className="font-semibold text-slate-700 dark:text-slate-200">
                  {optOi(analytics.totalCallVol)} / {optOi(analytics.totalPutVol)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-slate-400">Vol PCR</div>
                <div className="font-semibold text-slate-700 dark:text-slate-200">
                  {analytics.volPcr != null ? analytics.volPcr.toFixed(2) : '—'}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Dual Visual Analytics Charts: OI Distribution + IV Skew / Max Pain */}
      {selectedExpiry && chartRows.length > 1 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Chart 1: Call vs Put Open Interest Strike Distribution */}
          <section className="td-card p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Open Interest Distribution by Strike
                </h3>
                <p className="text-[11px] font-mono text-slate-400">
                  {hoverOiIdx != null && chartRows[hoverOiIdx]
                    ? `Strike ${chartRows[hoverOiIdx].strike.toLocaleString()} · Call OI ${optOi(
                        chartRows[hoverOiIdx].callOi
                      )} · Put OI ${optOi(chartRows[hoverOiIdx].putOi)}`
                    : `Call Wall ${analytics.maxCallStrike?.toLocaleString() || '—'} · Put Wall ${
                        analytics.maxPutStrike?.toLocaleString() || '—'
                      }`}
                </p>
              </div>
              <div className="flex items-center gap-3 text-[10px] font-mono">
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" /> Call OI
                </span>
                <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                  <span className="w-2.5 h-2.5 rounded-xs bg-rose-500 inline-block" /> Put OI
                </span>
                {analytics.atmStrike != null && <span className="text-blue-500">┆ ATM</span>}
              </div>
            </div>

            <div className="w-full overflow-x-auto">
              <svg
                viewBox="0 0 640 220"
                className="w-full h-52 select-none"
                onMouseLeave={() => setHoverOiIdx(null)}
              >
                {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                  const y = 180 - frac * 155;
                  return (
                    <g key={frac}>
                      <line
                        x1={42}
                        y1={y}
                        x2={628}
                        y2={y}
                        stroke="currentColor"
                        className="text-slate-200 dark:text-slate-800"
                        strokeDasharray={frac === 0 ? undefined : '3 3'}
                      />
                      <text
                        x={38}
                        y={y + 3}
                        textAnchor="end"
                        className="fill-slate-400 text-[9px] font-mono"
                      >
                        {Math.round(maxChartOi * frac).toLocaleString()}
                      </text>
                    </g>
                  );
                })}

                {chartRows.map((r, idx) => {
                  const plotW = 582;
                  const slotW = plotW / chartRows.length;
                  const x0 = 44 + idx * slotW;
                  const barW = Math.max(2, Math.min(12, slotW * 0.36));
                  const callH = (r.callOi / maxChartOi) * 155;
                  const putH = (r.putOi / maxChartOi) * 155;
                  const isMaxCall = r.strike === analytics.maxCallStrike;
                  const isMaxPut = r.strike === analytics.maxPutStrike;
                  const isAtm = r.strike === analytics.atmStrike;
                  const isMaxPain = r.strike === analytics.maxPainStrike;
                  const isHover = hoverOiIdx === idx;
                  const showLabel =
                    chartRows.length <= 16 ||
                    idx % Math.ceil(chartRows.length / 10) === 0 ||
                    isAtm;

                  return (
                    <g
                      key={r.strike}
                      onMouseEnter={() => setHoverOiIdx(idx)}
                      className="cursor-crosshair"
                    >
                      {isHover && (
                        <rect
                          x={x0}
                          y={20}
                          width={slotW}
                          height={160}
                          fill="currentColor"
                          className="text-slate-200/40 dark:text-slate-700/30"
                        />
                      )}
                      {isAtm && (
                        <line
                          x1={x0 + slotW / 2}
                          y1={18}
                          x2={x0 + slotW / 2}
                          y2={184}
                          stroke="#3b82f6"
                          strokeWidth={1.5}
                          strokeDasharray="3 3"
                        />
                      )}
                      {isMaxPain && !isAtm && (
                        <line
                          x1={x0 + slotW / 2}
                          y1={22}
                          x2={x0 + slotW / 2}
                          y2={182}
                          stroke="#f59e0b"
                          strokeWidth={1.2}
                          strokeDasharray="2 2"
                        />
                      )}

                      <rect
                        x={x0 + slotW / 2 - barW - 0.5}
                        y={180 - callH}
                        width={barW}
                        height={Math.max(0, callH)}
                        rx={1.5}
                        fill={isMaxCall ? '#059669' : '#10b981'}
                        opacity={isHover || isMaxCall ? 1 : 0.82}
                        stroke={isMaxCall ? '#a7f3d0' : 'none'}
                        strokeWidth={isMaxCall ? 1.2 : 0}
                      />

                      <rect
                        x={x0 + slotW / 2 + 0.5}
                        y={180 - putH}
                        width={barW}
                        height={Math.max(0, putH)}
                        rx={1.5}
                        fill={isMaxPut ? '#e11d48' : '#f43f5e'}
                        opacity={isHover || isMaxPut ? 1 : 0.82}
                        stroke={isMaxPut ? '#fecdd3' : 'none'}
                        strokeWidth={isMaxPut ? 1.2 : 0}
                      />

                      {isMaxCall && (
                        <text
                          x={x0 + slotW / 2 - barW / 2}
                          y={Math.max(12, 180 - callH - 4)}
                          textAnchor="middle"
                          className="fill-emerald-600 dark:fill-emerald-400 text-[9px] font-mono font-bold"
                        >
                          C-WALL
                        </text>
                      )}
                      {isMaxPut && (
                        <text
                          x={x0 + slotW / 2 + barW / 2}
                          y={Math.max(12, 180 - putH - 4)}
                          textAnchor="middle"
                          className="fill-rose-600 dark:fill-rose-400 text-[9px] font-mono font-bold"
                        >
                          P-WALL
                        </text>
                      )}

                      {showLabel && (
                        <text
                          x={x0 + slotW / 2}
                          y={197}
                          textAnchor="middle"
                          className={`text-[9px] font-mono ${
                            isAtm
                              ? 'fill-blue-600 dark:fill-blue-400 font-bold'
                              : 'fill-slate-400'
                          }`}
                        >
                          {r.strike >= 1000
                            ? `${(r.strike / 1000).toFixed(r.strike % 1000 === 0 ? 0 : 1)}k`
                            : r.strike}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          </section>

          {/* Chart 2: Toggleable IV Skew Smile & Max Pain Payoff Curve */}
          <section className="td-card p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {rightChartTab === 'iv' ? 'Volatility Smile (IV Skew)' : 'Max Pain Payoff Curve'}
                </h3>
                <p className="text-[11px] font-mono text-slate-400">
                  {rightChartTab === 'iv'
                    ? hoverRightIdx != null && chartRows[hoverRightIdx]
                      ? `Strike ${chartRows[hoverRightIdx].strike.toLocaleString()} · Call IV ${optIv(
                          chartRows[hoverRightIdx].call?.mark_iv
                        )} · Put IV ${optIv(chartRows[hoverRightIdx].put?.mark_iv)}`
                      : `ATM IV ${optIv(analytics.atmIv ?? undefined)} · Put–Call Skew ${
                          analytics.ivSkew != null
                            ? `${analytics.ivSkew >= 0 ? '+' : ''}${analytics.ivSkew.toFixed(1)}%`
                            : '—'
                        }`
                    : hoverRightIdx != null && painRows[hoverRightIdx]
                      ? `Expiry @ ${painRows[hoverRightIdx].strike.toLocaleString()} · Intrinsic Pain ${usdCompact(
                          painRows[hoverRightIdx].totalPayout
                        )}`
                      : `Lowest buyer payout @ ${analytics.maxPainStrike?.toLocaleString() || '—'}`}
                </p>
              </div>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => {
                    setRightChartTab('iv');
                    setHoverRightIdx(null);
                  }}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    rightChartTab === 'iv'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  IV Smile
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRightChartTab('pain');
                    setHoverRightIdx(null);
                  }}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    rightChartTab === 'pain'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Max Pain
                </button>
              </div>
            </div>

            <div className="w-full overflow-x-auto">
              <svg
                viewBox="0 0 640 220"
                className="w-full h-52 select-none"
                onMouseLeave={() => setHoverRightIdx(null)}
              >
                {rightChartTab === 'iv' ? (
                  <>
                    {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                      const val = minIv + (maxIv - minIv) * frac;
                      const y = 180 - frac * 155;
                      return (
                        <g key={frac}>
                          <line
                            x1={42}
                            y1={y}
                            x2={628}
                            y2={y}
                            stroke="currentColor"
                            className="text-slate-200 dark:text-slate-800"
                            strokeDasharray={frac === 0 ? undefined : '3 3'}
                          />
                          <text
                            x={38}
                            y={y + 3}
                            textAnchor="end"
                            className="fill-slate-400 text-[9px] font-mono"
                          >
                            {Math.round(val)}%
                          </text>
                        </g>
                      );
                    })}

                    {(() => {
                      const callPts: string[] = [];
                      const putPts: string[] = [];
                      const plotW = 582;
                      const span = Math.max(1, maxIv - minIv);
                      chartRows.forEach((r, idx) => {
                        const x =
                          chartRows.length === 1
                            ? 44 + plotW / 2
                            : 44 + (idx / (chartRows.length - 1)) * plotW;
                        const cIv = r.call?.mark_iv;
                        const pIv = r.put?.mark_iv;
                        if (cIv != null && Number.isFinite(cIv) && cIv > 0) {
                          const y = 180 - ((cIv - minIv) / span) * 155;
                          callPts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
                        }
                        if (pIv != null && Number.isFinite(pIv) && pIv > 0) {
                          const y = 180 - ((pIv - minIv) / span) * 155;
                          putPts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
                        }
                      });
                      return (
                        <>
                          {callPts.length > 1 && (
                            <polyline
                              fill="none"
                              stroke="#10b981"
                              strokeWidth={2}
                              points={callPts.join(' ')}
                            />
                          )}
                          {putPts.length > 1 && (
                            <polyline
                              fill="none"
                              stroke="#f43f5e"
                              strokeWidth={2}
                              strokeDasharray="4 2"
                              points={putPts.join(' ')}
                            />
                          )}
                        </>
                      );
                    })()}

                    {chartRows.map((r, idx) => {
                      const plotW = 582;
                      const slotW = plotW / chartRows.length;
                      const x =
                        chartRows.length === 1
                          ? 44 + plotW / 2
                          : 44 + (idx / (chartRows.length - 1)) * plotW;
                      const isAtm = r.strike === analytics.atmStrike;
                      const isHover = hoverRightIdx === idx;
                      const span = Math.max(1, maxIv - minIv);
                      const cIv = r.call?.mark_iv;
                      const pIv = r.put?.mark_iv;
                      const showLabel =
                        chartRows.length <= 16 ||
                        idx % Math.ceil(chartRows.length / 10) === 0 ||
                        isAtm;

                      return (
                        <g
                          key={r.strike}
                          onMouseEnter={() => setHoverRightIdx(idx)}
                          className="cursor-crosshair"
                        >
                          <rect
                            x={x - slotW / 2}
                            y={18}
                            width={slotW}
                            height={165}
                            fill="transparent"
                          />
                          {isAtm && (
                            <line
                              x1={x}
                              y1={18}
                              x2={x}
                              y2={182}
                              stroke="#3b82f6"
                              strokeWidth={1.5}
                              strokeDasharray="3 3"
                            />
                          )}
                          {isHover && (
                            <line
                              x1={x}
                              y1={18}
                              x2={x}
                              y2={182}
                              stroke="#94a3b8"
                              strokeWidth={1}
                            />
                          )}
                          {cIv != null && Number.isFinite(cIv) && cIv > 0 && (
                            <circle
                              cx={x}
                              cy={180 - ((cIv - minIv) / span) * 155}
                              r={isHover ? 4.5 : 2.5}
                              fill="#10b981"
                            />
                          )}
                          {pIv != null && Number.isFinite(pIv) && pIv > 0 && (
                            <circle
                              cx={x}
                              cy={180 - ((pIv - minIv) / span) * 155}
                              r={isHover ? 4.5 : 2.5}
                              fill="#f43f5e"
                            />
                          )}
                          {showLabel && (
                            <text
                              x={x}
                              y={197}
                              textAnchor="middle"
                              className={`text-[9px] font-mono ${
                                isAtm
                                  ? 'fill-blue-600 dark:fill-blue-400 font-bold'
                                  : 'fill-slate-400'
                              }`}
                            >
                              {r.strike >= 1000
                                ? `${(r.strike / 1000).toFixed(r.strike % 1000 === 0 ? 0 : 1)}k`
                                : r.strike}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </>
                ) : (
                  <>
                    {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                      const y = 180 - frac * 155;
                      return (
                        <g key={frac}>
                          <line
                            x1={42}
                            y1={y}
                            x2={628}
                            y2={y}
                            stroke="currentColor"
                            className="text-slate-200 dark:text-slate-800"
                            strokeDasharray={frac === 0 ? undefined : '3 3'}
                          />
                          <text
                            x={38}
                            y={y + 3}
                            textAnchor="end"
                            className="fill-slate-400 text-[9px] font-mono"
                          >
                            {usdCompact(maxPainVal * frac).replace('$', '')}
                          </text>
                        </g>
                      );
                    })}

                    {painRows.map((pt, idx) => {
                      const plotW = 582;
                      const slotW = plotW / painRows.length;
                      const x0 = 44 + idx * slotW;
                      const barW = Math.max(3, slotW * 0.65);
                      const callH = (pt.callPayout / maxPainVal) * 155;
                      const putH = (pt.putPayout / maxPainVal) * 155;
                      const isPain = pt.strike === analytics.maxPainStrike;
                      const isAtm = pt.strike === analytics.atmStrike;
                      const isHover = hoverRightIdx === idx;
                      const showLabel =
                        painRows.length <= 16 ||
                        idx % Math.ceil(painRows.length / 10) === 0 ||
                        isPain ||
                        isAtm;

                      return (
                        <g
                          key={pt.strike}
                          onMouseEnter={() => setHoverRightIdx(idx)}
                          className="cursor-crosshair"
                        >
                          <rect
                            x={x0 + (slotW - barW) / 2}
                            y={180 - putH}
                            width={barW}
                            height={Math.max(0, putH)}
                            fill={isPain ? '#f59e0b' : '#f43f5e'}
                            opacity={isHover || isPain ? 0.95 : 0.65}
                          />
                          <rect
                            x={x0 + (slotW - barW) / 2}
                            y={180 - putH - callH}
                            width={barW}
                            height={Math.max(0, callH)}
                            fill={isPain ? '#fbbf24' : '#10b981'}
                            opacity={isHover || isPain ? 0.95 : 0.65}
                          />
                          {isPain && (
                            <text
                              x={x0 + slotW / 2}
                              y={Math.max(14, 180 - putH - callH - 4)}
                              textAnchor="middle"
                              className="fill-amber-600 dark:fill-amber-400 text-[9px] font-mono font-bold"
                            >
                              PAIN
                            </text>
                          )}
                          {showLabel && (
                            <text
                              x={x0 + slotW / 2}
                              y={197}
                              textAnchor="middle"
                              className={`text-[9px] font-mono ${
                                isPain
                                  ? 'fill-amber-600 dark:fill-amber-400 font-bold'
                                  : isAtm
                                    ? 'fill-blue-600 dark:fill-blue-400 font-bold'
                                    : 'fill-slate-400'
                              }`}
                            >
                              {pt.strike >= 1000
                                ? `${(pt.strike / 1000).toFixed(pt.strike % 1000 === 0 ? 0 : 1)}k`
                                : pt.strike}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </>
                )}
              </svg>
            </div>
          </section>
        </div>
      )}

      {/* Multi-Leg Strategy Payoff & Black-Scholes Greeks Builder */}
      {selectedExpiry && spot != null && spot > 0 && chain.rows.length > 0 && (
        <OptionStrategyBuilder
          symbol={displaySymbol}
          spot={spot}
          expiryMs={Number(selectedExpiry)}
          quoteType={quoteType}
          rows={chain.rows}
          legs={strategyLegs}
          onChangeLegs={setStrategyLegs}
        />
      )}

      {/* Option Chain Ladder Table with Dual-Side Highest OI Row Highlights */}
      <section className="td-card p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <div className="flex flex-wrap items-center gap-3 text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-emerald-500/25 border border-emerald-500 inline-block" />
              Highest Call OI (#1 / #2)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-rose-500/25 border border-rose-500 inline-block" />
              Highest Put OI (#1 / #2)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="px-1 py-0.2 rounded bg-blue-500/15 text-blue-600 dark:text-blue-400 font-bold">
                ATM
              </span>
              At-The-Money
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="px-1 py-0.2 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 font-bold">
                PAIN
              </span>
              Max Pain Strike
            </span>
          </div>
          <span className="text-slate-400">
            Showing {displayRows.length} of {chain.rows.length} strikes · Quoted in {quoteAsset}
          </span>
        </div>

        <div className="overflow-x-auto max-h-[65vh] overflow-y-auto border border-slate-100 dark:border-slate-800 rounded-lg">
          <table className="w-full text-xs font-mono tabular-nums">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th
                  colSpan={5}
                  className="py-1.5 px-2 text-center border-r border-slate-200 dark:border-slate-800 text-emerald-600 dark:text-emerald-400"
                >
                  CALLS ({quoteAsset})
                </th>
                <th className="py-1.5 px-2 text-center">Strike</th>
                <th
                  colSpan={5}
                  className="py-1.5 px-2 text-center border-l border-slate-200 dark:border-slate-800 text-rose-600 dark:text-rose-400"
                >
                  PUTS ({quoteAsset})
                </th>
              </tr>
              <tr className="text-[11px]">
                <th className="py-1.5 px-2 text-right">Bid</th>
                <th className="py-1.5 px-2 text-right">Ask</th>
                <th className="py-1.5 px-2 text-right">Mark</th>
                <th className="py-1.5 px-2 text-right">IV</th>
                <th className="py-1.5 px-2 text-right border-r border-slate-200 dark:border-slate-800">
                  OI
                </th>
                <th className="py-1.5 px-2 text-center">Strike</th>
                <th className="py-1.5 px-2 text-right border-l border-slate-200 dark:border-slate-800">
                  Bid
                </th>
                <th className="py-1.5 px-2 text-right">Ask</th>
                <th className="py-1.5 px-2 text-right">Mark</th>
                <th className="py-1.5 px-2 text-right">IV</th>
                <th className="py-1.5 px-2 text-right">OI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {displayRows.map((r) => {
                const isMaxCall =
                  analytics.maxCallStrike != null && r.strike === analytics.maxCallStrike;
                const isSecCall =
                  !isMaxCall &&
                  analytics.secondCallStrike != null &&
                  r.strike === analytics.secondCallStrike;

                const isMaxPut =
                  analytics.maxPutStrike != null && r.strike === analytics.maxPutStrike;
                const isSecPut =
                  !isMaxPut &&
                  analytics.secondPutStrike != null &&
                  r.strike === analytics.secondPutStrike;

                const isAtm = analytics.atmStrike != null && r.strike === analytics.atmStrike;
                const isPain =
                  analytics.maxPainStrike != null && r.strike === analytics.maxPainStrike;

                const callItm = spot != null && r.strike < spot;
                const putItm = spot != null && r.strike > spot;

                const callPctBar =
                  analytics.maxCallOi > 0
                    ? Math.min(100, (r.callOi / analytics.maxCallOi) * 100)
                    : 0;
                const putPctBar =
                  analytics.maxPutOi > 0 ? Math.min(100, (r.putOi / analytics.maxPutOi) * 100) : 0;

                const callCellCls = isMaxCall
                  ? 'bg-emerald-500/18 dark:bg-emerald-500/20 text-emerald-950 dark:text-emerald-100 font-semibold'
                  : isSecCall
                    ? 'bg-emerald-500/9 dark:bg-emerald-500/10'
                    : callItm
                      ? 'bg-slate-50/75 dark:bg-slate-900/40'
                      : '';

                const putCellCls = isMaxPut
                  ? 'bg-rose-500/18 dark:bg-rose-500/20 text-rose-950 dark:text-rose-100 font-semibold'
                  : isSecPut
                    ? 'bg-rose-500/9 dark:bg-rose-500/10'
                    : putItm
                      ? 'bg-slate-50/75 dark:bg-slate-900/40'
                      : '';

                return (
                  <tr
                    key={r.strike}
                    className={`hover:bg-slate-100/60 dark:hover:bg-slate-800/50 transition-colors ${
                      isAtm ? 'ring-1 ring-inset ring-blue-500/45' : ''
                    }`}
                  >
                    <td
                      className={`py-1.5 px-2 text-right ${callCellCls} ${
                        isMaxCall ? 'border-l-2 border-l-emerald-500' : ''
                      }`}
                    >
                      {r.call?.bid_price != null && r.call.bid_price > 0 && spot ? (
                        <button
                          type="button"
                          onClick={() => {
                            const premUsd = quoteType === 'inverse' ? r.call!.bid_price! * spot : r.call!.bid_price!;
                            setStrategyLegs((prev) => [
                              ...prev,
                              {
                                id: `${r.strike}-call-SELL-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                                side: 'SELL',
                                type: 'call',
                                strike: r.strike,
                                qty: 1,
                                premiumUsd: premUsd,
                                ivPct: r.call?.mark_iv || 55,
                                expiryMs: Number(selectedExpiry) || Date.now() + 86400000,
                                delta: r.call?.delta,
                              },
                            ]);
                          }}
                          title="Sell 1x Call @ Bid (add to Strategy Builder)"
                          className="hover:underline text-rose-600 dark:text-rose-400 cursor-pointer"
                        >
                          {optPx(r.call?.bid_price, quoteType)}
                        </button>
                      ) : (
                        optPx(r.call?.bid_price, quoteType)
                      )}
                    </td>
                    <td className={`py-1.5 px-2 text-right ${callCellCls}`}>
                      {r.call?.ask_price != null && r.call.ask_price > 0 && spot ? (
                        <button
                          type="button"
                          onClick={() => {
                            const premUsd = quoteType === 'inverse' ? r.call!.ask_price! * spot : r.call!.ask_price!;
                            setStrategyLegs((prev) => [
                              ...prev,
                              {
                                id: `${r.strike}-call-BUY-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                                side: 'BUY',
                                type: 'call',
                                strike: r.strike,
                                qty: 1,
                                premiumUsd: premUsd,
                                ivPct: r.call?.mark_iv || 55,
                                expiryMs: Number(selectedExpiry) || Date.now() + 86400000,
                                delta: r.call?.delta,
                              },
                            ]);
                          }}
                          title="Buy 1x Call @ Ask (add to Strategy Builder)"
                          className="hover:underline text-emerald-600 dark:text-emerald-400 cursor-pointer"
                        >
                          {optPx(r.call?.ask_price, quoteType)}
                        </button>
                      ) : (
                        optPx(r.call?.ask_price, quoteType)
                      )}
                    </td>
                    <td className={`py-1.5 px-2 text-right ${callCellCls}`}>
                      {optPx(r.call?.mark_price, quoteType)}
                    </td>
                    <td className={`py-1.5 px-2 text-right ${callCellCls}`}>
                      {optIv(r.call?.mark_iv)}
                    </td>
                    <td
                      className={`relative py-1.5 px-2 text-right border-r border-slate-200 dark:border-slate-800 ${callCellCls}`}
                    >
                      {callPctBar > 0 && (
                        <span
                          className="absolute inset-y-0.5 right-0 bg-emerald-500/18 pointer-events-none rounded-l"
                          style={{ width: `${callPctBar}%` }}
                        />
                      )}
                      <span className="relative inline-flex items-center gap-1.5">
                        {isMaxCall && (
                          <span className="text-[9px] px-1 py-0.2 rounded bg-emerald-600 text-white font-bold">
                            #1 OI
                          </span>
                        )}
                        {isSecCall && (
                          <span className="text-[9px] px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-bold">
                            #2
                          </span>
                        )}
                        <span>{optOi(r.call?.open_interest)}</span>
                      </span>
                    </td>

                    {/* Strike Center Column */}
                    <td
                      className={`py-1.5 px-2 text-center font-bold whitespace-nowrap ${
                        isAtm
                          ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                          : isPain
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : 'bg-slate-50/80 dark:bg-slate-900/60 text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      <div className="inline-flex items-center gap-1">
                        <span>{Number(r.strike).toLocaleString()}</span>
                        {isAtm && (
                          <span className="text-[9px] px-1 rounded bg-blue-600 text-white">
                            ATM
                          </span>
                        )}
                        {isPain && (
                          <span className="text-[9px] px-1 rounded bg-amber-500 text-white">
                            PAIN
                          </span>
                        )}
                      </div>
                    </td>

                    {/* PUTS Side */}
                    <td
                      className={`py-1.5 px-2 text-right border-l border-slate-200 dark:border-slate-800 ${putCellCls}`}
                    >
                      {r.put?.bid_price != null && r.put.bid_price > 0 && spot ? (
                        <button
                          type="button"
                          onClick={() => {
                            const premUsd = quoteType === 'inverse' ? r.put!.bid_price! * spot : r.put!.bid_price!;
                            setStrategyLegs((prev) => [
                              ...prev,
                              {
                                id: `${r.strike}-put-SELL-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                                side: 'SELL',
                                type: 'put',
                                strike: r.strike,
                                qty: 1,
                                premiumUsd: premUsd,
                                ivPct: r.put?.mark_iv || 55,
                                expiryMs: Number(selectedExpiry) || Date.now() + 86400000,
                                delta: r.put?.delta,
                              },
                            ]);
                          }}
                          title="Sell 1x Put @ Bid (add to Strategy Builder)"
                          className="hover:underline text-rose-600 dark:text-rose-400 cursor-pointer"
                        >
                          {optPx(r.put?.bid_price, quoteType)}
                        </button>
                      ) : (
                        optPx(r.put?.bid_price, quoteType)
                      )}
                    </td>
                    <td className={`py-1.5 px-2 text-right ${putCellCls}`}>
                      {r.put?.ask_price != null && r.put.ask_price > 0 && spot ? (
                        <button
                          type="button"
                          onClick={() => {
                            const premUsd = quoteType === 'inverse' ? r.put!.ask_price! * spot : r.put!.ask_price!;
                            setStrategyLegs((prev) => [
                              ...prev,
                              {
                                id: `${r.strike}-put-BUY-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                                side: 'BUY',
                                type: 'put',
                                strike: r.strike,
                                qty: 1,
                                premiumUsd: premUsd,
                                ivPct: r.put?.mark_iv || 55,
                                expiryMs: Number(selectedExpiry) || Date.now() + 86400000,
                                delta: r.put?.delta,
                              },
                            ]);
                          }}
                          title="Buy 1x Put @ Ask (add to Strategy Builder)"
                          className="hover:underline text-emerald-600 dark:text-emerald-400 cursor-pointer"
                        >
                          {optPx(r.put?.ask_price, quoteType)}
                        </button>
                      ) : (
                        optPx(r.put?.ask_price, quoteType)
                      )}
                    </td>
                    <td className={`py-1.5 px-2 text-right ${putCellCls}`}>
                      {optPx(r.put?.mark_price, quoteType)}
                    </td>
                    <td className={`py-1.5 px-2 text-right ${putCellCls}`}>
                      {optIv(r.put?.mark_iv)}
                    </td>
                    <td
                      className={`relative py-1.5 px-2 text-right ${putCellCls} ${
                        isMaxPut ? 'border-r-2 border-r-rose-500' : ''
                      }`}
                    >
                      {putPctBar > 0 && (
                        <span
                          className="absolute inset-y-0.5 left-0 bg-rose-500/18 pointer-events-none rounded-r"
                          style={{ width: `${putPctBar}%` }}
                        />
                      )}
                      <span className="relative inline-flex items-center gap-1.5">
                        <span>{optOi(r.put?.open_interest)}</span>
                        {isMaxPut && (
                          <span className="text-[9px] px-1 py-0.2 rounded bg-rose-600 text-white font-bold">
                            #1 OI
                          </span>
                        )}
                        {isSecPut && (
                          <span className="text-[9px] px-1 py-0.2 rounded bg-rose-500/20 text-rose-700 dark:text-rose-300 font-bold">
                            #2
                          </span>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {!displayRows.length && (
                <tr>
                  <td colSpan={11} className="py-8 text-center text-slate-400 font-sans">
                    {loading
                      ? 'Loading multi-venue crypto option chain…'
                      : 'No strike rows match the current filter.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
