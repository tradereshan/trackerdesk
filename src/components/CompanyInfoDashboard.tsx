import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Award,
  Building2,
  Calendar,
  ChevronDown,
  ChevronUp,
  DollarSign,
  ExternalLink,
  Globe,
  Layers,
  MapPin,
  PieChart,
  RefreshCw,
  Search,
  ShieldCheck,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { PageSheetTable, SymbolSource, ViewId } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { YF_API } from '../services/marketApi';
import { istStamp, parseCSV } from '../utils/format';
import { StockSuiteTabStrip } from './NseFinancialsDashboard';

interface CompanyInfoDashboardProps {
  page: ViewId;
  sym: string;
  src: SymbolSource;
  onChangePage?: (p: ViewId) => void;
}

function numOf(v: unknown): number | null {
  if (v == null) return null;
  const s = String(v).trim().replace(/,/g, '');
  if (!s || s === 'NaN' || s === 'Infinity' || s === '-Infinity' || s === '—') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function strOf(v: unknown): string {
  if (v == null) return '';
  const s = String(v).trim();
  if (!s || s === 'NaN' || s === 'None' || s === 'null') return '';
  return s;
}

function currencySymbol(curr: string, yfSym: string): string {
  const c = curr.toUpperCase();
  if (c === 'INR' || yfSym.endsWith('.NS') || yfSym.endsWith('.BO')) return '₹';
  if (c === 'USD') return '$';
  if (c === 'EUR') return '€';
  if (c === 'GBP') return '£';
  if (c === 'JPY') return '¥';
  if (c === 'HKD') return 'HK$';
  return c ? `${c} ` : '';
}

function fmtMoneyBig(n: number | null, curr: string, yfSym: string): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const sym = currencySymbol(curr, yfSym);
  const isInr = curr.toUpperCase() === 'INR' || yfSym.endsWith('.NS') || yfSym.endsWith('.BO');

  if (isInr) {
    const cr = abs / 1e7;
    if (cr >= 100000) return `${sign}${sym}${(cr / 100000).toFixed(2)}L Cr`;
    if (cr >= 10) return `${sign}${sym}${cr.toLocaleString('en-IN', { maximumFractionDigits: 1 })} Cr`;
    if (cr >= 0.01) return `${sign}${sym}${cr.toFixed(2)} Cr`;
    return `${sign}${sym}${abs.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  }

  if (abs >= 1e12) return `${sign}${sym}${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}${sym}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${sym}${(abs / 1e6).toFixed(2)}M`;
  return `${sign}${sym}${abs.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

function fmtPrice(n: number | null, curr: string, yfSym: string): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const sym = currencySymbol(curr, yfSym);
  const isInr = curr.toUpperCase() === 'INR' || yfSym.endsWith('.NS') || yfSym.endsWith('.BO');
  return `${sym}${n.toLocaleString(isInr ? 'en-IN' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtCount(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e7) return `${(n / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e5) return `${(n / 1e5).toFixed(2)}L`;
  return n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

function fmtRatioPct(n: number | null): { text: string; num: number | null } {
  if (n == null || !Number.isFinite(n)) return { text: '—', num: null };
  const pct = n * 100;
  return { text: `${pct.toFixed(2)}%`, num: pct };
}

function fmtDivYieldPct(rawVal: number | null, divRate: number | null, price: number | null): string {
  if (rawVal == null || !Number.isFinite(rawVal)) {
    if (divRate != null && price && price > 0) {
      return `${((divRate / price) * 100).toFixed(2)}%`;
    }
    return '—';
  }
  // yfinance sometimes sends 0.012 (ratio) or 1.2 (already pct) depending on endpoint version
  if (divRate != null && price && price > 0) {
    const expectedPct = (divRate / price) * 100;
    const asRatio = rawVal * 100;
    const pct = Math.abs(asRatio - expectedPct) <= Math.abs(rawVal - expectedPct) ? asRatio : rawVal;
    return `${pct.toFixed(2)}%`;
  }
  const pct = Math.abs(rawVal) < 0.2 ? rawVal * 100 : rawVal;
  return `${pct.toFixed(2)}%`;
}

function fmtEpochDate(v: unknown): string {
  const s = strOf(v);
  if (!s) return '—';
  const n = Number(s);
  if (Number.isFinite(n) && n > 1e8) {
    const ms = n > 1e12 ? n : n * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    }
  }
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  return s;
}

function fmtMultiple(n: number | null, suffix = 'x'): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `${n.toFixed(2)}${suffix}`;
}

export const CompanyInfoDashboard: React.FC<CompanyInfoDashboardProps> = ({
  page,
  sym,
  src,
  onChangePage,
}) => {
  const yfSym = useMemo(() => {
    const x = String(sym || '').trim().toUpperCase();
    if (!x) return '';
    if (src === 'yf') return x;
    return x.endsWith('.NS') ? x : `${x}.NS`;
  }, [sym, src]);

  const cacheRef = useRef<Map<string, { info: Record<string, string>; at: number }>>(new Map());
  const [, setRenderTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [search, setSearch] = useState('');
  const [summaryExpanded, setSummaryExpanded] = useState(false);

  const loadInfo = useCallback(
    async (force = false) => {
      if (!yfSym) {
        setStatusMsg('Search or select a stock first.');
        return;
      }
      if (!force && cacheRef.current.has(yfSym)) {
        const cached = cacheRef.current.get(yfSym)!;
        setStatusMsg(`Loaded ${yfSym} · ${istStamp(cached.at)}`);
        setRenderTick((t) => t + 1);
        return;
      }
      setLoading(true);
      setStatusMsg(`Loading ${yfSym}…`);
      try {
        const r = await fetch(`${YF_API}/api/yf_info/${encodeURIComponent(yfSym)}`, {
          cache: 'no-store',
        });
        if (r.status === 204) {
          cacheRef.current.set(yfSym, { info: {}, at: Date.now() });
        } else {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const parsed = parseCSV(await r.text()).filter((x) =>
            Object.values(x).some((v) => String(v ?? '').trim() !== '')
          );
          cacheRef.current.set(yfSym, { info: parsed[0] || {}, at: Date.now() });
        }
        setStatusMsg(`Loaded ${yfSym} · ${istStamp(Date.now())}`);
        setRenderTick((t) => t + 1);
      } catch (e) {
        setStatusMsg(`Could not load: ${e instanceof Error ? e.message : 'Request failed'}`);
      } finally {
        setLoading(false);
      }
    },
    [yfSym]
  );

  useEffect(() => {
    setSummaryExpanded(false);
    loadInfo(false);
  }, [yfSym, loadInfo]);

  const cached = cacheRef.current.get(yfSym);
  const info = cached?.info || {};
  const hasData = Object.keys(info).length > 0;

  const curr = strOf(info.currency) || strOf(info.financialCurrency) || (yfSym.endsWith('.NS') ? 'INR' : 'USD');
  const longName = strOf(info.longName) || strOf(info.shortName) || yfSym;
  const exchange = strOf(info.fullExchangeName) || strOf(info.exchange) || (yfSym.endsWith('.NS') ? 'NSE India' : '');

  const companySheetTables = useMemo<PageSheetTable[]>(() => {
    const entries = Object.entries(info).filter(([, v]) => v != null && String(v).trim() !== '' && String(v) !== 'NaN');
    return [
      {
        tabName: 'Stocks - Company Info',
        description: `${longName || yfSym} Yahoo Finance profile & fundamentals`,
        headers: ['Symbol', 'Metric', 'Value'],
        rows: entries.slice(0, 400).map(([k, v]) => [yfSym, k, String(v)]),
      },
    ];
  }, [info, longName, yfSym]);

  usePublishPageSheet('nseYfInfo', companySheetTables);
  const sector = strOf(info.sectorDisp) || strOf(info.sector);
  const industry = strOf(info.industryDisp) || strOf(info.industry);
  const website = strOf(info.website);
  const summaryText = strOf(info.longBusinessSummary);

  const price = numOf(info.currentPrice) ?? numOf(info.regularMarketPrice);
  const prevClose = numOf(info.previousClose) ?? numOf(info.regularMarketPreviousClose);
  const openPrice = numOf(info.regularMarketOpen) ?? numOf(info.open);
  const dayLow = numOf(info.dayLow) ?? numOf(info.regularMarketDayLow);
  const dayHigh = numOf(info.dayHigh) ?? numOf(info.regularMarketDayHigh);
  const vol = numOf(info.volume) ?? numOf(info.regularMarketVolume);
  const avgVol = numOf(info.averageVolume);
  const vol10d = numOf(info.averageVolume10days);

  const dayChg =
    numOf(info.regularMarketChange) ?? (price != null && prevClose != null ? price - prevClose : null);
  const dayChgPct =
    numOf(info.regularMarketChangePercent) ??
    (dayChg != null && prevClose && prevClose > 0 ? (dayChg / prevClose) * 100 : null);

  const low52 = numOf(info.fiftyTwoWeekLow);
  const high52 = numOf(info.fiftyTwoWeekHigh);
  const dma50 = numOf(info.fiftyDayAverage);
  const dma200 = numOf(info.twoHundredDayAverage);
  const chg52w = numOf(info['52WeekChange']);

  const range52Pos =
    price != null && low52 != null && high52 != null && high52 > low52
      ? Math.max(0, Math.min(100, ((price - low52) / (high52 - low52)) * 100))
      : null;
  const pctFrom52High = price != null && high52 && high52 > 0 ? ((price - high52) / high52) * 100 : null;
  const pctFrom52Low = price != null && low52 && low52 > 0 ? ((price - low52) / low52) * 100 : null;
  const pctVs50D = price != null && dma50 && dma50 > 0 ? ((price - dma50) / dma50) * 100 : null;
  const pctVs200D = price != null && dma200 && dma200 > 0 ? ((price - dma200) / dma200) * 100 : null;

  const mktCap = numOf(info.marketCap) ?? numOf(info.nonDilutedMarketCap);
  const ev = numOf(info.enterpriseValue);
  const trailingPE = numOf(info.trailingPE);
  const forwardPE = numOf(info.forwardPE);
  const pegRatio = numOf(info.pegRatio) ?? numOf(info.trailingPegRatio);
  const pb = numOf(info.priceToBook);
  const ps = numOf(info.priceToSalesTrailing12Months);
  const evRev = numOf(info.enterpriseToRevenue);
  const evEbitda = numOf(info.enterpriseToEbitda);
  const bookVal = numOf(info.bookValue);
  const beta = numOf(info.beta);

  // Analyst targets
  const tgtLow = numOf(info.targetLowPrice);
  const tgtMean = numOf(info.targetMeanPrice);
  const tgtMedian = numOf(info.targetMedianPrice);
  const tgtHigh = numOf(info.targetHighPrice);
  const recKey = strOf(info.recommendationKey).replace(/_/g, ' ').toUpperCase();
  const recMean = numOf(info.recommendationMean);
  const analystCount = numOf(info.numberOfAnalystOpinions);
  const targetUpside = price && tgtMean ? ((tgtMean - price) / price) * 100 : null;

  // Financials & profitability
  const totalRev = numOf(info.totalRevenue);
  const grossProfits = numOf(info.grossProfits);
  const ebitda = numOf(info.ebitda);
  const netIncome = numOf(info.netIncomeToCommon);
  const trailingEps = numOf(info.trailingEps);
  const forwardEps = numOf(info.forwardEps);
  const revPerShare = numOf(info.revenuePerShare);

  const grossMargin = fmtRatioPct(numOf(info.grossMargins));
  const ebitdaMargin = fmtRatioPct(numOf(info.ebitdaMargins));
  const opMargin = fmtRatioPct(numOf(info.operatingMargins));
  const netMargin = fmtRatioPct(numOf(info.profitMargins));
  const roe = fmtRatioPct(numOf(info.returnOnEquity));
  const roa = fmtRatioPct(numOf(info.returnOnAssets));
  const revGrowth = fmtRatioPct(numOf(info.revenueGrowth));
  const earnGrowth = fmtRatioPct(numOf(info.earningsGrowth));
  const earnQGrowth = fmtRatioPct(numOf(info.earningsQuarterlyGrowth));

  // Balance sheet & cash flow
  const totalCash = numOf(info.totalCash);
  const totalDebt = numOf(info.totalDebt);
  const netCash = totalCash != null && totalDebt != null ? totalCash - totalDebt : null;
  const cashPerShare = numOf(info.totalCashPerShare);
  const debtToEquity = numOf(info.debtToEquity);
  const currentRatio = numOf(info.currentRatio);
  const quickRatio = numOf(info.quickRatio);
  const ocf = numOf(info.operatingCashflow);
  const fcf = numOf(info.freeCashflow);
  const fcfYield = fcf != null && mktCap && mktCap > 0 ? (fcf / mktCap) * 100 : null;

  // Ownership & share structure
  const sharesOut = numOf(info.sharesOutstanding);
  const floatShares = numOf(info.floatShares);
  const insidersPct = fmtRatioPct(numOf(info.heldPercentInsiders));
  const instPct = fmtRatioPct(numOf(info.heldPercentInstitutions));
  const publicPct =
    insidersPct.num != null || instPct.num != null
      ? Math.max(0, 100 - (insidersPct.num || 0) - (instPct.num || 0))
      : null;

  // Dividends
  const divRate = numOf(info.dividendRate);
  const divYieldStr = fmtDivYieldPct(numOf(info.dividendYield), divRate, price);
  const trailingDivRate = numOf(info.trailingAnnualDividendRate);
  const trailingDivYieldStr = fmtDivYieldPct(numOf(info.trailingAnnualDividendYield), trailingDivRate, price);
  const fiveYrDivYield = numOf(info.fiveYearAvgDividendYield);
  const payoutRatio = fmtRatioPct(numOf(info.payoutRatio));
  const lastDivVal = numOf(info.lastDividendValue);

  // Governance / Location
  const employees = numOf(info.fullTimeEmployees);
  const locationStr = [strOf(info.city), strOf(info.state), strOf(info.country)].filter(Boolean).join(', ');
  const auditRisk = numOf(info.auditRisk);
  const boardRisk = numOf(info.boardRisk);
  const compRisk = numOf(info.compensationRisk);
  const overallRisk = numOf(info.overallRisk);

  const q = search.trim().toLowerCase();
  const matchesSection = (keywords: string) => !q || keywords.toLowerCase().includes(q);

  const recBadgeColor = /STRONG_?BUY|BUY/i.test(recKey)
    ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
    : /UNDERPERFORM|SELL/i.test(recKey)
      ? 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/30'
      : 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/30';

  return (
    <div className="space-y-4">
      {/* Top Unified Suite Header */}
      <div className="td-card p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs uppercase tracking-wider text-slate-500 font-semibold">
                Stock Analysis &amp; Financials Suite
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400">
                {yfSym || 'Selected Ticker'}
              </span>
              {exchange && (
                <>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">{exchange}</span>
                </>
              )}
            </div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
              {hasData ? longName : 'Company Overview, Valuation & Key Ratios'}
            </h1>
            {hasData && (sector || industry) && (
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {[sector, industry].filter(Boolean).join(' · ')}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter sections or metrics…"
                className="pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-52 focus:outline-none focus:border-blue-500"
              />
            </div>
            <button
              type="button"
              onClick={() => loadInfo(true)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        <StockSuiteTabStrip page={page} onChangePage={onChangePage} statusMsg={statusMsg} />
      </div>

      {/* Empty / Loading State */}
      {!hasData && (
        <div className="td-card p-8 text-center text-xs text-slate-500 dark:text-slate-400">
          {loading
            ? `Fetching company profile and market metrics for ${yfSym}…`
            : `No Yahoo company info available for ${yfSym || 'selected ticker'}. Press Refresh to retry.`}
        </div>
      )}

      {hasData && (
        <>
          {/* 1. LIVE MARKET SNAPSHOT & 52-WEEK TECHNICAL POSITION */}
          {matchesSection('price snapshot market cap enterprise value 52 week range dma moving average volume beta') && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Price & Core Size Card */}
              <div className="td-card p-4 lg:col-span-5 flex flex-col justify-between space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Market Price Snapshot
                    </div>
                    <div className="flex items-baseline gap-2.5 mt-1">
                      <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {fmtPrice(price, curr, yfSym)}
                      </span>
                      {dayChgPct != null && (
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums inline-flex items-center gap-0.5 ${
                            dayChgPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {dayChgPct >= 0 ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                          {dayChg != null ? `${dayChg >= 0 ? '+' : ''}${dayChg.toFixed(2)} ` : ''}
                          ({dayChgPct >= 0 ? '+' : ''}
                          {dayChgPct.toFixed(2)}%)
                        </span>
                      )}
                    </div>
                  </div>
                  {recKey && (
                    <span className={`px-2.5 py-1 rounded-md border font-mono text-[11px] font-bold ${recBadgeColor}`}>
                      {recKey}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-400">Market Cap</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtMoneyBig(mktCap, curr, yfSym)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Enterprise Value</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtMoneyBig(ev, curr, yfSym)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Prev Close / Open</div>
                    <div className="font-mono font-medium text-slate-800 dark:text-slate-200">
                      {fmtPrice(prevClose, curr, yfSym)} / {fmtPrice(openPrice, curr, yfSym)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Day Range</div>
                    <div className="font-mono font-medium text-slate-800 dark:text-slate-200">
                      {fmtPrice(dayLow, curr, yfSym)} – {fmtPrice(dayHigh, curr, yfSym)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Day Volume</div>
                    <div className="font-mono font-medium text-slate-800 dark:text-slate-200">
                      {fmtCount(vol)}
                      {vol != null && avgVol && avgVol > 0 && (
                        <span className="ml-1 text-[10px] text-slate-400">
                          ({(vol / avgVol).toFixed(2)}x avg)
                        </span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Avg Vol (3M / 10D)</div>
                    <div className="font-mono font-medium text-slate-800 dark:text-slate-200">
                      {fmtCount(avgVol)} / {fmtCount(vol10d)}
                    </div>
                  </div>
                </div>
              </div>

              {/* 52-Week Range & Moving Average Analytics */}
              <div className="td-card p-4 lg:col-span-7 flex flex-col justify-between space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-blue-500" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      52-Week Range &amp; Moving Average Position
                    </h2>
                  </div>
                  {chg52w != null && (
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        chg52w >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      52W Return: {chg52w >= 0 ? '+' : ''}
                      {(chg52w * 100).toFixed(1)}%
                    </span>
                  )}
                </div>

                {/* 52W Range Bar */}
                {low52 != null && high52 != null && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <div>
                        <span className="text-[10px] text-slate-400 block">52W Low</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {fmtPrice(low52, curr, yfSym)}
                        </span>
                        {pctFrom52Low != null && (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 ml-1">
                            (+{pctFrom52Low.toFixed(1)}%)
                          </span>
                        )}
                      </div>
                      <div className="text-center">
                        <span className="text-[10px] text-slate-400 block">Range Percentile</span>
                        <span className="font-bold text-blue-600 dark:text-blue-400">
                          {range52Pos != null ? `${range52Pos.toFixed(0)}%` : '—'}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-slate-400 block">52W High</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {fmtPrice(high52, curr, yfSym)}
                        </span>
                        {pctFrom52High != null && (
                          <span className="text-[10px] text-rose-500 ml-1">
                            ({pctFrom52High.toFixed(1)}%)
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="relative h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-visible">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-rose-500 via-amber-400 to-emerald-500 opacity-75"
                        style={{ width: `${range52Pos ?? 50}%` }}
                      />
                      {range52Pos != null && (
                        <div
                          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-blue-600 border-2 border-white dark:border-slate-900 shadow"
                          style={{ left: `${range52Pos}%` }}
                          title={`Current price at ${range52Pos.toFixed(1)}% of 52W range`}
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* 50D / 200D Moving Averages & Beta */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50/70 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">50-Day Moving Avg</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                      {fmtPrice(dma50, curr, yfSym)}
                    </div>
                    {pctVs50D != null && (
                      <div
                        className={`font-mono text-[10px] font-semibold mt-0.5 ${
                          pctVs50D >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                        }`}
                      >
                        {pctVs50D >= 0 ? '+' : ''}
                        {pctVs50D.toFixed(2)}% vs 50D
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50/70 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">200-Day Moving Avg</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                      {fmtPrice(dma200, curr, yfSym)}
                    </div>
                    {pctVs200D != null && (
                      <div
                        className={`font-mono text-[10px] font-semibold mt-0.5 ${
                          pctVs200D >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                        }`}
                      >
                        {pctVs200D >= 0 ? '+' : ''}
                        {pctVs200D.toFixed(2)}% vs 200D
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50/70 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-800 col-span-2 sm:col-span-1">
                    <div className="text-[10px] text-slate-400">Trend Signal &amp; Beta</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                      {dma50 != null && dma200 != null
                        ? dma50 > dma200
                          ? 'Bullish (50D > 200D)'
                          : 'Bearish (50D < 200D)'
                        : '—'}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 mt-0.5">
                      Beta: {beta != null ? beta.toFixed(2) : '—'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. DEDICATED LONG BUSINESS SUMMARY & CORPORATE PROFILE SECTION */}
          {matchesSection(`about business summary overview headquarters employees website sector industry ${summaryText} ${locationStr}`) && (
            <section className="td-card p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-blue-500" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Business Overview &amp; Corporate Profile
                  </h2>
                </div>
                {website && (
                  <a
                    href={website.startsWith('http') ? website : `https://${website}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>{website.replace(/^https?:\/\//i, '')}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Separated Long Business Summary */}
                <div className="lg:col-span-8 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Long Business Summary
                  </div>
                  {summaryText ? (
                    <div className="space-y-2">
                      <p className="text-xs sm:text-[13px] leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-line">
                        {summaryExpanded || summaryText.length <= 580
                          ? summaryText
                          : `${summaryText.slice(0, 580).trimEnd()}…`}
                      </p>
                      {summaryText.length > 580 && (
                        <button
                          type="button"
                          onClick={() => setSummaryExpanded((x) => !x)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          {summaryExpanded ? (
                            <>
                              <span>Show less</span>
                              <ChevronUp className="w-3.5 h-3.5" />
                            </>
                          ) : (
                            <>
                              <span>Read full business summary</span>
                              <ChevronDown className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">Business description is not available for this ticker.</p>
                  )}
                </div>

                {/* Corporate Profile Metadata */}
                <div className="lg:col-span-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-slate-500 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-slate-400" />
                      Sector
                    </span>
                    <span className="font-medium text-right text-slate-900 dark:text-slate-100">
                      {sector || '—'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-slate-500">Industry</span>
                    <span className="font-medium text-right text-slate-900 dark:text-slate-100">
                      {industry || '—'}
                    </span>
                  </div>
                  {locationStr && (
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-slate-500 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-slate-400" />
                        Headquarters
                      </span>
                      <span className="font-medium text-right text-slate-900 dark:text-slate-100">
                        {locationStr}
                      </span>
                    </div>
                  )}
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-slate-500 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-slate-400" />
                      Employees
                    </span>
                    <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                      {employees != null ? employees.toLocaleString('en-IN') : '—'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-slate-500">Reporting Currency</span>
                    <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                      {curr}
                    </span>
                  </div>
                  {strOf(info.mostRecentQuarter) && (
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-slate-500">Most Recent Quarter</span>
                      <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                        {fmtEpochDate(info.mostRecentQuarter)}
                      </span>
                    </div>
                  )}
                  {strOf(info.lastSplitFactor) && (
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-slate-500">Last Split</span>
                      <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                        {strOf(info.lastSplitFactor)} ({fmtEpochDate(info.lastSplitDate)})
                      </span>
                    </div>
                  )}
                  {overallRisk != null && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px]">
                      <span className="text-slate-500">ISS Governance Risk</span>
                      <span className="font-mono text-slate-700 dark:text-slate-300">
                        Overall {overallRisk}/10
                        {auditRisk != null && ` · Audit ${auditRisk}`}
                        {boardRisk != null && ` · Board ${boardRisk}`}
                        {compRisk != null && ` · Comp ${compRisk}`}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* 3. ANALYST CONSENSUS & VALUATION MULTIPLES */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Analyst Targets */}
            {matchesSection('analyst consensus target price upside recommendation opinions') && (
              <section className="td-card p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Target className="w-4 h-4 text-indigo-500" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Analyst Consensus &amp; Price Targets
                    </h2>
                  </div>
                  {analystCount != null && (
                    <span className="font-mono text-[11px] text-slate-500">
                      {analystCount} Analysts Covered
                    </span>
                  )}
                </div>

                {tgtMean != null || recKey ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="p-2.5 rounded-lg bg-slate-50/70 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-800">
                        <div className="text-[10px] text-slate-400">Mean Target</div>
                        <div className="font-mono text-base font-bold text-slate-900 dark:text-slate-100">
                          {fmtPrice(tgtMean, curr, yfSym)}
                        </div>
                        {targetUpside != null && (
                          <div
                            className={`font-mono text-[11px] font-semibold ${
                              targetUpside >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                            }`}
                          >
                            {targetUpside >= 0 ? '+' : ''}
                            {targetUpside.toFixed(1)}% implied
                          </div>
                        )}
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50/70 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-800">
                        <div className="text-[10px] text-slate-400">Median Target</div>
                        <div className="font-mono text-base font-bold text-slate-900 dark:text-slate-100">
                          {fmtPrice(tgtMedian, curr, yfSym)}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">
                          Rating: {recMean != null ? `${recMean.toFixed(2)} / 5` : '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50/70 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-800">
                        <div className="text-[10px] text-slate-400">Consensus Call</div>
                        <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                          {recKey || '—'}
                        </div>
                        <div className="text-[10px] text-slate-400">1=Strong Buy, 5=Sell</div>
                      </div>
                    </div>

                    {tgtLow != null && tgtHigh != null && tgtHigh > tgtLow && (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex justify-between text-[11px] font-mono text-slate-500">
                          <span>Low: {fmtPrice(tgtLow, curr, yfSym)}</span>
                          <span>High: {fmtPrice(tgtHigh, curr, yfSym)}</span>
                        </div>
                        <div className="relative h-2 rounded-full bg-slate-100 dark:bg-slate-800">
                          {(() => {
                            const minV = Math.min(tgtLow, price ?? tgtLow);
                            const maxV = Math.max(tgtHigh, price ?? tgtHigh);
                            const span = maxV - minV || 1;
                            const meanPct = tgtMean != null ? ((tgtMean - minV) / span) * 100 : null;
                            const curPct = price != null ? ((price - minV) / span) * 100 : null;
                            return (
                              <>
                                <div
                                  className="absolute top-0 bottom-0 rounded-full bg-indigo-500/30"
                                  style={{
                                    left: `${((tgtLow - minV) / span) * 100}%`,
                                    width: `${((tgtHigh - tgtLow) / span) * 100}%`,
                                  }}
                                />
                                {meanPct != null && (
                                  <div
                                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-indigo-600"
                                    style={{ left: `${meanPct}%` }}
                                    title={`Mean target: ${fmtPrice(tgtMean, curr, yfSym)}`}
                                  />
                                )}
                                {curPct != null && (
                                  <div
                                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-amber-500 border-2 border-white dark:border-slate-900 shadow"
                                    style={{ left: `${curPct}%` }}
                                    title={`Current price: ${fmtPrice(price, curr, yfSym)}`}
                                  />
                                )}
                              </>
                            );
                          })()}
                        </div>
                        <div className="flex justify-between text-[10px] text-slate-400">
                          <span>● Amber dot = Current Price</span>
                          <span>● Indigo dot = Mean Target</span>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    No analyst consensus target data reported for this symbol.
                  </p>
                )}
              </section>
            )}

            {/* Valuation Multiples */}
            {matchesSection('valuation multiples pe pb peg ev ebitda revenue book value') && (
              <section className="td-card p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-emerald-500" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Valuation Multiples &amp; Per-Share Anchors
                  </h2>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Trailing P/E</div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {fmtMultiple(trailingPE)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Forward P/E</div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {fmtMultiple(forwardPE)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">PEG Ratio</div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {pegRatio != null ? pegRatio.toFixed(2) : '—'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Price / Book</div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {fmtMultiple(pb)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Price / Sales</div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {fmtMultiple(ps)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">EV / EBITDA</div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {fmtMultiple(evEbitda)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">EV / Revenue</div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {fmtMultiple(evRev)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Book Value / Share</div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {fmtPrice(bookVal, curr, yfSym)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">EPS (TTM / Fwd)</div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {trailingEps != null ? trailingEps.toFixed(1) : '—'} / {forwardEps != null ? forwardEps.toFixed(1) : '—'}
                    </div>
                  </div>
                </div>
              </section>
            )}
          </div>

          {/* 4. PROFITABILITY, MARGINS, GROWTH & FINANCIAL HEALTH */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Profitability & Growth */}
            {matchesSection('profitability margins gross ebitda operating net profit roe roa revenue earnings growth eps') && (
              <section className="td-card p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-emerald-500" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Profitability, Margins &amp; Growth
                    </h2>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400">TTM Snapshot</span>
                </div>

                {/* Scale Tiles */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2 rounded-lg bg-slate-50/70 dark:bg-slate-900/50">
                    <div className="text-[10px] text-slate-400">Revenue (TTM)</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtMoneyBig(totalRev, curr, yfSym)}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50/70 dark:bg-slate-900/50">
                    <div className="text-[10px] text-slate-400">Gross Profit</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtMoneyBig(grossProfits, curr, yfSym)}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50/70 dark:bg-slate-900/50">
                    <div className="text-[10px] text-slate-400">EBITDA</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtMoneyBig(ebitda, curr, yfSym)}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50/70 dark:bg-slate-900/50">
                    <div className="text-[10px] text-slate-400">Net Income</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtMoneyBig(netIncome, curr, yfSym)}
                    </div>
                  </div>
                </div>

                {/* Visual Margin & Return Bars */}
                <div className="space-y-2.5 text-xs">
                  {[
                    { label: 'Gross Margin', val: grossMargin, color: 'bg-blue-500' },
                    { label: 'EBITDA Margin', val: ebitdaMargin, color: 'bg-indigo-500' },
                    { label: 'Operating Margin', val: opMargin, color: 'bg-cyan-500' },
                    { label: 'Net Profit Margin', val: netMargin, color: 'bg-emerald-500' },
                    { label: 'Return on Equity (ROE)', val: roe, color: 'bg-amber-500' },
                    { label: 'Return on Assets (ROA)', val: roa, color: 'bg-purple-500' },
                  ].map((m) => (
                    <div key={m.label} className="space-y-1">
                      <div className="flex justify-between">
                        <span className="text-slate-600 dark:text-slate-300">{m.label}</span>
                        <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {m.val.text}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${m.val.num != null && m.val.num < 0 ? 'bg-rose-500' : m.color}`}
                          style={{
                            width: `${m.val.num != null ? Math.min(100, Math.max(0, Math.abs(m.val.num))) : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Growth & Per-Share */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-400">Rev Growth (YoY)</div>
                    <div
                      className={`font-mono font-bold ${
                        (revGrowth.num ?? 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                      }`}
                    >
                      {revGrowth.num != null && revGrowth.num > 0 ? '+' : ''}
                      {revGrowth.text}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Earnings Growth</div>
                    <div
                      className={`font-mono font-bold ${
                        (earnGrowth.num ?? 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                      }`}
                    >
                      {earnGrowth.num != null && earnGrowth.num > 0 ? '+' : ''}
                      {earnGrowth.text}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Qtr Earn Growth</div>
                    <div
                      className={`font-mono font-bold ${
                        (earnQGrowth.num ?? 0) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                      }`}
                    >
                      {earnQGrowth.num != null && earnQGrowth.num > 0 ? '+' : ''}
                      {earnQGrowth.text}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Rev / Share</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtPrice(revPerShare, curr, yfSym)}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Balance Sheet Strength & Cash Flow */}
            {matchesSection('balance sheet cash debt equity liquidity current quick ratio operating free cash flow fcf yield') && (
              <section className="td-card p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-blue-500" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Liquidity, Leverage &amp; Cash Generation
                    </h2>
                  </div>
                  {netCash != null && (
                    <span
                      className={`font-mono text-xs font-semibold ${
                        netCash >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {netCash >= 0 ? 'Net Cash: ' : 'Net Debt: '}
                      {fmtMoneyBig(Math.abs(netCash), curr, yfSym)}
                    </span>
                  )}
                </div>

                {/* Cash vs Debt Visual Comparison */}
                {(totalCash != null || totalDebt != null) && (
                  <div className="space-y-2 p-3 rounded-lg bg-slate-50/70 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-800 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-300">Total Cash &amp; Equivalents</span>
                      <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        {fmtMoneyBig(totalCash, curr, yfSym)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-300">Total Debt</span>
                      <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                        {fmtMoneyBig(totalDebt, curr, yfSym)}
                      </span>
                    </div>
                    {(() => {
                      const maxVal = Math.max(totalCash || 0, totalDebt || 0, 1);
                      const cashW = ((totalCash || 0) / maxVal) * 100;
                      const debtW = ((totalDebt || 0) / maxVal) * 100;
                      return (
                        <div className="space-y-1 pt-1">
                          <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${cashW}%` }} />
                          </div>
                          <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div className="h-full bg-rose-500 rounded-full" style={{ width: `${debtW}%` }} />
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Operating Cash Flow</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtMoneyBig(ocf, curr, yfSym)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Free Cash Flow</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtMoneyBig(fcf, curr, yfSym)}
                    </div>
                    {fcfYield != null && (
                      <div className="font-mono text-[10px] text-slate-400">
                        FCF Yield: {fcfYield.toFixed(2)}%
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Cash / Share</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtPrice(cashPerShare, curr, yfSym)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Debt / Equity</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {debtToEquity != null ? `${debtToEquity.toFixed(1)}%` : '—'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Current Ratio</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {currentRatio != null ? fmtMultiple(currentRatio) : '—'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Quick Ratio</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {quickRatio != null ? fmtMultiple(quickRatio) : '—'}
                    </div>
                  </div>
                </div>
              </section>
            )}
          </div>

          {/* 5. SHAREHOLDING STRUCTURE & DIVIDEND PROFILE */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Ownership & Share Structure */}
            {matchesSection('ownership shareholding insiders promoters institutions float shares outstanding') && (
              <section className="td-card p-4 space-y-4">
                <div className="flex items-center gap-2">
                  <PieChart className="w-4 h-4 text-cyan-500" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Shareholding Structure &amp; Float
                  </h2>
                </div>

                {(insidersPct.num != null || instPct.num != null) && (
                  <div className="space-y-2">
                    <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                      {insidersPct.num != null && insidersPct.num > 0 && (
                        <div
                          className="bg-blue-600 h-full"
                          style={{ width: `${Math.min(100, insidersPct.num)}%` }}
                          title={`Promoters / Insiders: ${insidersPct.text}`}
                        />
                      )}
                      {instPct.num != null && instPct.num > 0 && (
                        <div
                          className="bg-emerald-500 h-full"
                          style={{ width: `${Math.min(100, instPct.num)}%` }}
                          title={`Institutions: ${instPct.text}`}
                        />
                      )}
                      {publicPct != null && publicPct > 0 && (
                        <div
                          className="bg-slate-300 dark:bg-slate-600 h-full"
                          style={{ width: `${publicPct}%` }}
                          title={`Public / Other: ${publicPct.toFixed(1)}%`}
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-xs bg-blue-600" />
                        <span className="text-slate-500">Insiders / Promoters:</span>
                        <b className="text-slate-900 dark:text-slate-100">{insidersPct.text}</b>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                        <span className="text-slate-500">Institutions:</span>
                        <b className="text-slate-900 dark:text-slate-100">{instPct.text}</b>
                      </span>
                      {publicPct != null && (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-xs bg-slate-400" />
                          <span className="text-slate-500">Public / Other:</span>
                          <b className="text-slate-900 dark:text-slate-100">{publicPct.toFixed(2)}%</b>
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="text-[10px] text-slate-400">Shares Outstanding</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtCount(sharesOut)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Public Float Shares</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtCount(floatShares)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Float % of Total</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {floatShares != null && sharesOut && sharesOut > 0
                        ? `${((floatShares / sharesOut) * 100).toFixed(1)}%`
                        : '—'}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Dividend Profile */}
            {matchesSection('dividend yield payout ratio ex dividend date rate') && (
              <section className="td-card p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Award className="w-4 h-4 text-amber-500" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Dividend &amp; Payout Profile
                    </h2>
                  </div>
                  {strOf(info.exDividendDate) && (
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500">
                      <Calendar className="w-3 h-3" />
                      Ex-Div: {fmtEpochDate(info.exDividendDate)}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Annual Div Rate</div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {fmtPrice(divRate, curr, yfSym)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Dividend Yield</div>
                    <div className="font-mono text-sm font-bold text-emerald-600 dark:text-emerald-400">
                      {divYieldStr}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Payout Ratio</div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {payoutRatio.text}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Trailing 12M Rate / Yield</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fmtPrice(trailingDivRate, curr, yfSym)} ({trailingDivYieldStr})
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">5Y Avg Yield</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {fiveYrDivYield != null ? `${fiveYrDivYield.toFixed(2)}%` : '—'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-100 dark:border-slate-800">
                    <div className="text-[10px] text-slate-400">Last Dividend</div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {lastDivVal != null ? `${fmtPrice(lastDivVal, curr, yfSym)} · ${fmtEpochDate(info.lastDividendDate)}` : '—'}
                    </div>
                  </div>
                </div>
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
};
