import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PageSheetTable, SymbolSource, ViewId } from '../types';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { YF_API } from '../services/marketApi';
import { istStamp, parseCSV } from '../utils/format';
import {
  ArrowDownRight,
  ArrowUpRight,
  RefreshCw,
} from 'lucide-react';

export const STOCK_TABS: { id: ViewId; label: string }[] = [
  { id: 'yahooDaily', label: 'Daily Chart' },
  { id: 'nseYfInfo', label: 'Company Info' },
  { id: 'nseIncome', label: 'Income Statement' },
  { id: 'nseBalance', label: 'Balance Sheet' },
  { id: 'nseCashflow', label: 'Cash Flow' },
  { id: 'nseActions', label: 'Dividends & Splits' },
  { id: 'nseNews', label: 'News & Events' },
];

export const StockSuiteTabStrip: React.FC<{
  page: ViewId;
  onChangePage?: (p: ViewId) => void;
  statusMsg?: string;
}> = ({ page, onChangePage, statusMsg }) => {
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
      {STOCK_TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onChangePage?.(t.id)}
          className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            page === t.id
              ? 'bg-blue-600 text-white font-semibold shadow-xs'
              : 'bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          {t.label}
        </button>
      ))}
      {statusMsg && <span className="text-[11px] font-mono text-slate-400 ml-auto">{statusMsg}</span>}
    </div>
  );
};

interface NseFinancialsDashboardProps {
  page: ViewId;
  sym: string;
  src: SymbolSource;
  onChangePage?: (p: ViewId) => void;
}

/* ---------- Value Parsing & Formatting Helpers ---------- */

export function parseFinVal(v: unknown): number | null {
  if (v == null) return null;
  const s = String(v).trim().replace(/,/g, '');
  if (!s || s === '—' || s === 'NaN') return null;
  const clean = s.replace(/\s*C$/i, '').replace(/\s*Cr$/i, '').trim();
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

export function fmtFinVal(n: number | null | undefined, isCr = true): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (isCr) {
    if (abs >= 100000) {
      return `${sign}₹${(abs / 100000).toFixed(2)}L Cr`;
    }
    return `${sign}₹${abs.toLocaleString('en-IN', { maximumFractionDigits: 1 })} Cr`;
  }
  return `${sign}${abs.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export function fmtPctVal(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `${n.toFixed(1)}%`;
}

export function fmtGrowthPct(curr: number | null, prev: number | null): { text: string; num: number | null; dir: number } {
  if (curr == null || prev == null || prev === 0) return { text: '—', num: null, dir: 0 };
  const pct = ((curr - prev) / Math.abs(prev)) * 100;
  const dir = pct > 0 ? 1 : pct < 0 ? -1 : 0;
  return {
    text: `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`,
    num: pct,
    dir,
  };
}

export function calcCagr(oldest: number | null, latest: number | null, periodsCount: number): { text: string; num: number | null } {
  if (oldest == null || latest == null || oldest <= 0 || latest <= 0 || periodsCount <= 1) {
    return { text: '—', num: null };
  }
  const cagr = (Math.pow(latest / oldest, 1 / (periodsCount - 1)) - 1) * 100;
  return {
    text: `${cagr >= 0 ? '+' : ''}${cagr.toFixed(1)}%`,
    num: cagr,
  };
}

export function formatPeriodLabel(dateStr: string): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr.slice(0, 10);
  const yr = d.getFullYear() % 100;
  const month = d.getMonth() + 1;
  const mNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mName = mNames[month - 1] || '';
  if (month === 3) return `FY${yr}`;
  return `${mName} '${yr}`;
}

function findRow(rows: Record<string, string>[], fieldNames: string[]): Record<string, string> | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const targets = fieldNames.map(norm);
  return rows.find((r) => targets.includes(norm(r.field || '')));
}

/* ==================== MAIN COMPONENT ==================== */

export const NseFinancialsDashboard: React.FC<NseFinancialsDashboardProps> = ({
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

  const [period, setPeriod] = useState<'annual' | 'quarterly'>('annual');
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [searchFilter, setSearchFilter] = useState('');

  // Cache of loaded CSV datasets
  const cacheRef = useRef<Map<string, { rows: Record<string, string>[]; at: number }>>(new Map());
  const [, setRenderTick] = useState(0);

  const cacheKey = useMemo(() => {
    if (!yfSym) return '';
    return `${page}|${yfSym}|${period === 'quarterly'}`;
  }, [page, yfSym, period]);

  // Load data for active statement
  const loadData = async (force = false) => {
    if (!yfSym) {
      setStatusMsg('Please select or search a stock first.');
      return;
    }
    const key = cacheKey;
    if (!key) return;

    if (!force && cacheRef.current.has(key)) {
      const cached = cacheRef.current.get(key)!;
      setStatusMsg(`Loaded ${yfSym} · ${istStamp(cached.at)}`);
      setRenderTick((t) => t + 1);
      return;
    }

    const enc = encodeURIComponent(yfSym);
    let url = '';
    const isQ = period === 'quarterly';
    if (page === 'nseIncome') url = `${YF_API}/api/yf_income_stmt/${enc}?quarterly=${isQ}`;
    else if (page === 'nseBalance') url = `${YF_API}/api/yf_balance_sheet/${enc}?quarterly=${isQ}`;
    else if (page === 'nseCashflow') url = `${YF_API}/api/yf_cashflow/${enc}?quarterly=${isQ}`;
    else if (page === 'nseActions') url = `${YF_API}/api/yf_actions/${enc}`;

    if (!url) return;
    setLoading(true);
    setStatusMsg(`Loading ${yfSym}…`);

    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (r.status === 204) {
        cacheRef.current.set(key, { rows: [], at: Date.now() });
      } else {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const parsed = parseCSV(await r.text()).filter((x) =>
          Object.values(x).some((v) => String(v ?? '').trim() !== '')
        );
        cacheRef.current.set(key, { rows: parsed, at: Date.now() });
      }
      setStatusMsg(`Loaded ${yfSym} · ${istStamp(Date.now())}`);
      setRenderTick((t) => t + 1);
    } catch (e) {
      setStatusMsg(`Error loading ${yfSym}: ${e instanceof Error ? e.message : 'Request failed'}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(false);
  }, [cacheKey]);

  const cached = cacheRef.current.get(cacheKey);
  const rows = cached?.rows || [];

  // Parse valid period columns (chronological order)
  const periods = useMemo(() => {
    if (!rows.length || page === 'nseActions') return [];
    const rawKeys = Object.keys(rows[0]).filter((k) => k !== 'field');
    const sorted = rawKeys.sort((a, b) => {
      const da = Date.parse(a) || 0;
      const db = Date.parse(b) || 0;
      return da - db;
    });
    // Filter out completely empty stub periods
    return sorted.filter((p) => rows.some((r) => parseFinVal(r[p]) != null));
  }, [rows, page]);

  const financialsSheetTables = useMemo<PageSheetTable[]>(() => {
    if (!rows.length) return [];
    const headers = Object.keys(rows[0]);
    const tabMap: Record<string, string> = {
      nseIncome: 'Stocks - Income Statement',
      nseBalance: 'Stocks - Balance Sheet',
      nseCashflow: 'Stocks - Cash Flow',
      nseActions: 'Stocks - Actions',
    };
    const tabName = tabMap[page] || 'Stocks - Financials';
    return [
      {
        tabName,
        description: `${yfSym} ${tabName} (${period})`,
        headers: ['Symbol', ...headers],
        rows: rows.slice(0, 600).map((r) => [yfSym, ...headers.map((h) => r[h] ?? '')]),
      },
    ];
  }, [rows, page, yfSym, period]);

  usePublishPageSheet(page, financialsSheetTables);

  /* ==================== 1. EXTRACTED INCOME STATEMENT INTELLIGENCE ==================== */
  const incomeMetrics = useMemo(() => {
    if (page !== 'nseIncome' || !rows.length || !periods.length) return null;

    const revRow = findRow(rows, ['Total Revenue', 'Operating Revenue', 'Revenue']);
    const costRow = findRow(rows, ['Cost Of Revenue', 'Reconciled Cost Of Revenue']);
    const grossRow = findRow(rows, ['Gross Profit']);
    const ebitdaRow = findRow(rows, ['EBITDA', 'Normalized EBITDA']);
    const ebitRow = findRow(rows, ['Operating Income', 'EBIT']);
    const preTaxRow = findRow(rows, ['Pretax Income', 'Pre Tax Income']);
    const taxRow = findRow(rows, ['Tax Provision']);
    const netRow = findRow(rows, ['Net Income', 'Net Income Common Stockholders', 'Net Income Continuous Operations']);
    const epsRow = findRow(rows, ['Basic EPS', 'Diluted EPS']);

    const periodsData = periods.map((p, idx) => {
      const rev = parseFinVal(revRow?.[p]);
      const cost = parseFinVal(costRow?.[p]);
      const gross = parseFinVal(grossRow?.[p]) ?? (rev != null && cost != null ? rev - cost : null);
      const ebitda = parseFinVal(ebitdaRow?.[p]);
      const ebit = parseFinVal(ebitRow?.[p]);
      const preTax = parseFinVal(preTaxRow?.[p]);
      const tax = parseFinVal(taxRow?.[p]);
      const net = parseFinVal(netRow?.[p]);
      const eps = parseFinVal(epsRow?.[p]);

      const prevP = idx > 0 ? periods[idx - 1] : null;
      const prevRev = prevP ? parseFinVal(revRow?.[prevP]) : null;
      const prevNet = prevP ? parseFinVal(netRow?.[prevP]) : null;
      const prevEbitda = prevP ? parseFinVal(ebitdaRow?.[prevP]) : null;
      const prevEps = prevP ? parseFinVal(epsRow?.[prevP]) : null;

      const revGrowth = fmtGrowthPct(rev, prevRev);
      const netGrowth = fmtGrowthPct(net, prevNet);
      const ebitdaGrowth = fmtGrowthPct(ebitda, prevEbitda);
      const epsGrowth = fmtGrowthPct(eps, prevEps);

      const grossMargin = rev && gross != null ? (gross / rev) * 100 : null;
      const ebitdaMargin = rev && ebitda != null ? (ebitda / rev) * 100 : null;
      const operatingMargin = rev && ebit != null ? (ebit / rev) * 100 : null;
      const netMargin = rev && net != null ? (net / rev) * 100 : null;

      return {
        rawPeriod: p,
        label: formatPeriodLabel(p),
        rev,
        cost,
        gross,
        ebitda,
        ebit,
        preTax,
        tax,
        net,
        eps,
        revGrowth,
        netGrowth,
        ebitdaGrowth,
        epsGrowth,
        grossMargin,
        ebitdaMargin,
        operatingMargin,
        netMargin,
      };
    });

    const latest = periodsData[periodsData.length - 1];
    const oldest = periodsData[0];
    const cagrRev = calcCagr(oldest.rev, latest.rev, periodsData.length);
    const cagrNet = calcCagr(oldest.net, latest.net, periodsData.length);
    const cagrEbitda = calcCagr(oldest.ebitda, latest.ebitda, periodsData.length);

    return {
      periodsData,
      latest,
      oldest,
      cagrRev,
      cagrNet,
      cagrEbitda,
    };
  }, [page, rows, periods]);

  /* ==================== 2. EXTRACTED BALANCE SHEET INTELLIGENCE ==================== */
  const balanceMetrics = useMemo(() => {
    if (page !== 'nseBalance' || !rows.length || !periods.length) return null;

    const assetsRow = findRow(rows, ['Total Assets']);
    const equityRow = findRow(rows, ['Stockholders Equity', 'Common Stock Equity', 'Total Equity Gross Minority Interest']);
    const debtRow = findRow(rows, ['Total Debt']);
    const netDebtRow = findRow(rows, ['Net Debt']);
    const wcRow = findRow(rows, ['Working Capital']);
    const cashRow = findRow(rows, ['Cash And Cash Equivalents', 'Cash Cash Equivalents And Short Term Investments', 'End Cash Position']);
    const sharesRow = findRow(rows, ['Ordinary Shares Number', 'Share Issued']);
    const tangibleRow = findRow(rows, ['Tangible Book Value', 'Net Tangible Assets']);
    const liabRow = findRow(rows, ['Total Liabilities Net Minority Interest']);

    const periodsData = periods.map((p, idx) => {
      const assets = parseFinVal(assetsRow?.[p]);
      const equity = parseFinVal(equityRow?.[p]);
      const debt = parseFinVal(debtRow?.[p]);
      const netDebt = parseFinVal(netDebtRow?.[p]);
      const wc = parseFinVal(wcRow?.[p]);
      const cash = parseFinVal(cashRow?.[p]);
      const shares = parseFinVal(sharesRow?.[p]);
      const tangible = parseFinVal(tangibleRow?.[p]);
      const liab = parseFinVal(liabRow?.[p]);

      const prevP = idx > 0 ? periods[idx - 1] : null;
      const prevAssets = prevP ? parseFinVal(assetsRow?.[prevP]) : null;
      const prevEquity = prevP ? parseFinVal(equityRow?.[prevP]) : null;
      const prevDebt = prevP ? parseFinVal(debtRow?.[prevP]) : null;

      const assetsGrowth = fmtGrowthPct(assets, prevAssets);
      const equityGrowth = fmtGrowthPct(equity, prevEquity);
      const debtGrowth = fmtGrowthPct(debt, prevDebt);

      const debtToEquity = equity && debt != null ? debt / equity : null;
      const bookValuePerShare = equity && shares ? (equity * 10000000) / shares : null;

      return {
        rawPeriod: p,
        label: formatPeriodLabel(p),
        assets,
        equity,
        debt,
        netDebt,
        wc,
        cash,
        shares,
        tangible,
        liab,
        assetsGrowth,
        equityGrowth,
        debtGrowth,
        debtToEquity,
        bookValuePerShare,
      };
    });

    const latest = periodsData[periodsData.length - 1];
    const oldest = periodsData[0];
    const cagrAssets = calcCagr(oldest.assets, latest.assets, periodsData.length);
    const cagrEquity = calcCagr(oldest.equity, latest.equity, periodsData.length);

    return {
      periodsData,
      latest,
      oldest,
      cagrAssets,
      cagrEquity,
    };
  }, [page, rows, periods]);

  /* ==================== 3. EXTRACTED CASH FLOW INTELLIGENCE ==================== */
  const cashflowMetrics = useMemo(() => {
    if (page !== 'nseCashflow' || !rows.length || !periods.length) return null;

    const ocfRow = findRow(rows, ['Operating Cash Flow', 'Operating Cashflow']);
    const capexRow = findRow(rows, ['Capital Expenditure', 'CapEx']);
    const fcfRow = findRow(rows, ['Free Cash Flow']);
    const finRow = findRow(rows, ['Financing Cash Flow']);
    const invRow = findRow(rows, ['Investing Cash Flow']);
    const divRow = findRow(rows, ['Cash Dividends Paid', 'Common Stock Dividend Paid']);
    const endCashRow = findRow(rows, ['End Cash Position', 'Beginning Cash Position']);

    const periodsData = periods.map((p, idx) => {
      const ocf = parseFinVal(ocfRow?.[p]);
      const capex = parseFinVal(capexRow?.[p]);
      const fcf = parseFinVal(fcfRow?.[p]);
      const fin = parseFinVal(finRow?.[p]);
      const inv = parseFinVal(invRow?.[p]);
      const divPaid = parseFinVal(divRow?.[p]);
      const endCash = parseFinVal(endCashRow?.[p]);

      const prevP = idx > 0 ? periods[idx - 1] : null;
      const prevOcf = prevP ? parseFinVal(ocfRow?.[prevP]) : null;
      const prevFcf = prevP ? parseFinVal(fcfRow?.[prevP]) : null;

      const ocfGrowth = fmtGrowthPct(ocf, prevOcf);
      const fcfGrowth = fmtGrowthPct(fcf, prevFcf);

      return {
        rawPeriod: p,
        label: formatPeriodLabel(p),
        ocf,
        capex: capex != null ? Math.abs(capex) : null,
        fcf,
        fin,
        inv,
        divPaid: divPaid != null ? Math.abs(divPaid) : null,
        endCash,
        ocfGrowth,
        fcfGrowth,
      };
    });

    const latest = periodsData[periodsData.length - 1];
    const oldest = periodsData[0];
    const cagrOcf = calcCagr(oldest.ocf, latest.ocf, periodsData.length);
    const cagrFcf = calcCagr(oldest.fcf, latest.fcf, periodsData.length);

    return {
      periodsData,
      latest,
      oldest,
      cagrOcf,
      cagrFcf,
    };
  }, [page, rows, periods]);

  /* ==================== 4. EXTRACTED DIVIDENDS & ACTIONS INTELLIGENCE ==================== */
  const actionsMetrics = useMemo(() => {
    if (page !== 'nseActions' || !rows.length) return null;

    interface DivItem {
      date: string;
      div: number;
      split: number;
    }
    const items: DivItem[] = [];
    for (const r of rows) {
      const d = Number(r.dividends) || 0;
      const s = Number(r.stock_splits) || 0;
      const dt = String(r.date || '').slice(0, 10);
      if (d > 0 || s > 0) {
        items.push({ date: dt, div: d, split: s });
      }
    }

    // Group annual dividends by calendar year
    const byYear: Record<string, number> = {};
    for (const item of items) {
      if (item.div > 0) {
        const y = item.date.slice(0, 4);
        byYear[y] = (byYear[y] || 0) + item.div;
      }
    }

    const annualYears = Object.keys(byYear).sort();
    const annualSeries = annualYears.map((yr, idx) => {
      const total = byYear[yr];
      const prevYr = idx > 0 ? annualYears[idx - 1] : null;
      const prevTotal = prevYr ? byYear[prevYr] : null;
      const growth = fmtGrowthPct(total, prevTotal);
      return {
        year: yr,
        total: Math.round(total * 100) / 100,
        growth,
      };
    });

    const divOnly = items.filter((x) => x.div > 0).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    const splitsOnly = items.filter((x) => x.split > 0).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));

    const latestDiv = divOnly[0] || null;
    const latestSplit = splitsOnly[0] || null;

    // Growth rates
    const nY = annualSeries.length;
    const latestAnnual = nY ? annualSeries[nY - 1] : null;
    const prevAnnual = nY >= 2 ? annualSeries[nY - 2] : null;
    const threeYrAgo = nY >= 4 ? annualSeries[nY - 4] : null;
    const fiveYrAgo = nY >= 6 ? annualSeries[nY - 6] : null;

    const yoy1 = latestAnnual && prevAnnual ? fmtGrowthPct(latestAnnual.total, prevAnnual.total) : null;
    const cagr3 = latestAnnual && threeYrAgo ? calcCagr(threeYrAgo.total, latestAnnual.total, 4) : null;
    const cagr5 = latestAnnual && fiveYrAgo ? calcCagr(fiveYrAgo.total, latestAnnual.total, 6) : null;

    return {
      allActions: items.sort((a, b) => Date.parse(b.date) - Date.parse(a.date)),
      divOnly,
      splitsOnly,
      annualSeries,
      latestDiv,
      latestSplit,
      consecutiveYears: annualYears.length,
      yoy1,
      cagr3,
      cagr5,
    };
  }, [page, rows]);

  // Tab definitions use exported STOCK_TABS so all Stock Suite views share the single newer navigation

  return (
    <div className="space-y-4">
      {/* Top Header & Navigation Subtabs */}
      <div className="td-card p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs uppercase tracking-wider text-slate-500 font-semibold">
                Stock Analysis &amp; Financials Suite
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400">
                {yfSym || 'Selected Ticker'}
              </span>
            </div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
              {page === 'nseIncome'
                ? 'Income Statement & Multi-Year Growth'
                : page === 'nseBalance'
                  ? 'Balance Sheet & Capital Structure'
                  : page === 'nseCashflow'
                    ? 'Cash Flow & Free Cash Flow Generation'
                    : 'Dividends, Growth CAGR & Corporate Actions'}
            </h1>
          </div>

          {/* Controls: Period Switcher, Refresh button, Status */}
          <div className="flex flex-wrap items-center gap-2">
            {page !== 'nseActions' && (
              <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setPeriod('annual')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    period === 'annual'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  Annual (FY)
                </button>
                <button
                  type="button"
                  onClick={() => setPeriod('quarterly')}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                    period === 'quarterly'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  Quarterly (Qtr)
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* Unified Newer Tab Strip */}
        <StockSuiteTabStrip page={page} onChangePage={onChangePage} statusMsg={statusMsg} />
      </div>

      {/* ========================================================================= */}
      {/* 1. INCOME STATEMENT VIEW                                                  */}
      {/* ========================================================================= */}
      {page === 'nseIncome' && incomeMetrics && (
        <div className="space-y-4">
          {/* Executive KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {/* Revenue Card */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Total Revenue ({incomeMetrics.latest.label})</span>
                <span className="font-mono text-[10px] text-slate-400">3Y CAGR {incomeMetrics.cagrRev.text}</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {fmtFinVal(incomeMetrics.latest.rev)}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span
                  className={`font-mono font-semibold tabular-nums inline-flex items-center ${
                    incomeMetrics.latest.revGrowth.dir > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : incomeMetrics.latest.revGrowth.dir < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500'
                  }`}
                >
                  {incomeMetrics.latest.revGrowth.dir > 0 ? (
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  ) : incomeMetrics.latest.revGrowth.dir < 0 ? (
                    <ArrowDownRight className="w-3.5 h-3.5" />
                  ) : null}
                  {incomeMetrics.latest.revGrowth.text} YoY
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-[11px] text-slate-500">topline growth</span>
              </div>
            </div>

            {/* EBITDA Card */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>EBITDA ({incomeMetrics.latest.label})</span>
                <span className="font-mono text-[10px] text-slate-400">
                  Margin {fmtPctVal(incomeMetrics.latest.ebitdaMargin)}
                </span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {fmtFinVal(incomeMetrics.latest.ebitda)}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span
                  className={`font-mono font-semibold tabular-nums inline-flex items-center ${
                    incomeMetrics.latest.ebitdaGrowth.dir > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {incomeMetrics.latest.ebitdaGrowth.text} YoY
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-[11px] text-slate-500">operating cash profit</span>
              </div>
            </div>

            {/* Net Income (PAT) Card */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Net Income (PAT)</span>
                <span className="font-mono text-[10px] text-slate-400">
                  Margin {fmtPctVal(incomeMetrics.latest.netMargin)}
                </span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {fmtFinVal(incomeMetrics.latest.net)}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span
                  className={`font-mono font-semibold tabular-nums inline-flex items-center ${
                    incomeMetrics.latest.netGrowth.dir > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {incomeMetrics.latest.netGrowth.text} YoY
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-[11px] text-slate-500">bottom-line</span>
              </div>
            </div>

            {/* EPS Card */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Earnings Per Share (EPS)</span>
                <span className="font-mono text-[10px] text-slate-400">{incomeMetrics.latest.label}</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {incomeMetrics.latest.eps != null ? `₹${incomeMetrics.latest.eps.toFixed(2)}` : '—'}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span
                  className={`font-mono font-semibold tabular-nums inline-flex items-center ${
                    incomeMetrics.latest.epsGrowth.dir > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {incomeMetrics.latest.epsGrowth.text} YoY
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-[11px] text-slate-500">per share return</span>
              </div>
            </div>
          </div>

          {/* Visual Growth & Margin Expansion Trajectory Chart */}
          <div className="td-card p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Revenue, EBITDA & Net Profit Multi-Year Trajectory
                </h3>
                <p className="text-[11px] text-slate-400">
                  Visual growth comparison across fiscal reporting periods with margin breakdown
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-blue-500" />
                  Revenue
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-indigo-500" />
                  EBITDA
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                  Net Profit
                </span>
              </div>
            </div>

            {/* SVG Visual Bars */}
            <div className="pt-2 overflow-x-auto">
              <div className="min-w-[480px] grid grid-cols-4 gap-4">
                {incomeMetrics.periodsData.map((p) => {
                  const maxRev = Math.max(...incomeMetrics.periodsData.map((d) => d.rev || 1));
                  const rH = p.rev ? (p.rev / maxRev) * 110 : 0;
                  const eH = p.ebitda ? (p.ebitda / maxRev) * 110 : 0;
                  const nH = p.net ? (p.net / maxRev) * 110 : 0;

                  return (
                    <div
                      key={p.rawPeriod}
                      className="p-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 space-y-2 flex flex-col justify-between"
                    >
                      <div className="flex items-baseline justify-between">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                          {p.label}
                        </span>
                        <span
                          className={`font-mono text-[10px] font-semibold tabular-nums ${
                            p.revGrowth.dir > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : p.revGrowth.dir < 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-400'
                          }`}
                        >
                          {p.revGrowth.text}
                        </span>
                      </div>

                      {/* Bar Group */}
                      <div className="h-28 flex items-end justify-center gap-2 pt-2 border-b border-slate-200 dark:border-slate-800">
                        {/* Revenue Bar */}
                        <div className="flex flex-col items-center gap-1">
                          <div
                            className="w-5 bg-blue-500 rounded-t transition-all duration-300"
                            style={{ height: `${Math.max(4, rH)}px` }}
                            title={`Revenue: ${fmtFinVal(p.rev)}`}
                          />
                          <span className="text-[9px] font-mono text-slate-400">Rev</span>
                        </div>
                        {/* EBITDA Bar */}
                        <div className="flex flex-col items-center gap-1">
                          <div
                            className="w-5 bg-indigo-500 rounded-t transition-all duration-300"
                            style={{ height: `${Math.max(4, eH)}px` }}
                            title={`EBITDA: ${fmtFinVal(p.ebitda)}`}
                          />
                          <span className="text-[9px] font-mono text-slate-400">OP</span>
                        </div>
                        {/* Net Income Bar */}
                        <div className="flex flex-col items-center gap-1">
                          <div
                            className="w-5 bg-emerald-500 rounded-t transition-all duration-300"
                            style={{ height: `${Math.max(4, nH)}px` }}
                            title={`Net Income: ${fmtFinVal(p.net)}`}
                          />
                          <span className="text-[9px] font-mono text-slate-400">PAT</span>
                        </div>
                      </div>

                      {/* Metric Summary under each period */}
                      <div className="space-y-1 text-[11px] pt-1">
                        <div className="flex justify-between font-mono">
                          <span className="text-slate-400">Rev</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {fmtFinVal(p.rev)}
                          </span>
                        </div>
                        <div className="flex justify-between font-mono">
                          <span className="text-slate-400">PAT</span>
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {fmtFinVal(p.net)}
                          </span>
                        </div>
                        <div className="flex justify-between font-mono text-[10px]">
                          <span className="text-slate-400">Margin</span>
                          <span className="font-medium text-slate-600 dark:text-slate-300">
                            {fmtPctVal(p.netMargin)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Extracted Core Income Statement Table */}
          <div className="td-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Core Income Statement Breakdown (₹ Crores)
              </h3>
              <span className="text-[11px] font-mono text-slate-400">
                Sorted across {incomeMetrics.periodsData.length} periods
              </span>
            </div>

            <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs font-mono text-left tabular-nums">
                <thead className="bg-slate-50 dark:bg-slate-900/80 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold text-slate-700 dark:text-slate-200 w-1/3">
                      Line Item
                    </th>
                    {incomeMetrics.periodsData.map((p) => (
                      <th key={p.rawPeriod} className="py-2.5 px-3 text-right">
                        <div>{p.label}</div>
                        <div className="text-[10px] font-normal text-slate-400">{p.rawPeriod.slice(0, 10)}</div>
                      </th>
                    ))}
                    <th className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-200">Latest YoY</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {[
                    { label: 'Total Revenue', get: (d: any) => d.rev, growth: incomeMetrics.latest.revGrowth },
                    { label: 'Cost of Revenue', get: (d: any) => d.cost },
                    { label: 'Gross Profit', get: (d: any) => d.gross },
                    { label: 'Operating Income (EBIT)', get: (d: any) => d.ebit },
                    { label: 'EBITDA (Cash Operating Profit)', get: (d: any) => d.ebitda, growth: incomeMetrics.latest.ebitdaGrowth },
                    { label: 'Pre-tax Income (EBT)', get: (d: any) => d.preTax },
                    { label: 'Tax Provision', get: (d: any) => d.tax },
                    { label: 'Net Income (Profit After Tax)', get: (d: any) => d.net, growth: incomeMetrics.latest.netGrowth, bold: true },
                    { label: 'Basic EPS (₹ / share)', get: (d: any) => d.eps, isCr: false, growth: incomeMetrics.latest.epsGrowth },
                  ].map((rowItem, idx) => (
                    <tr
                      key={idx}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-900/50 ${
                        rowItem.bold ? 'font-bold bg-slate-50/40 dark:bg-slate-900/30' : ''
                      }`}
                    >
                      <td className="py-2 px-3 text-slate-800 dark:text-slate-200 font-sans font-medium">
                        {rowItem.label}
                      </td>
                      {incomeMetrics.periodsData.map((p) => (
                        <td key={p.rawPeriod} className="py-2 px-3 text-right">
                          {fmtFinVal(rowItem.get(p), rowItem.isCr !== false)}
                        </td>
                      ))}
                      <td className="py-2 px-3 text-right">
                        {rowItem.growth ? (
                          <span
                            className={`font-semibold ${
                              rowItem.growth.dir > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : rowItem.growth.dir < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-400'
                            }`}
                          >
                            {rowItem.growth.text}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 2. BALANCE SHEET VIEW                                                     */}
      {/* ========================================================================= */}
      {page === 'nseBalance' && balanceMetrics && (
        <div className="space-y-4">
          {/* Executive KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {/* Total Assets */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Total Assets ({balanceMetrics.latest.label})</span>
                <span className="font-mono text-[10px] text-slate-400">3Y CAGR {balanceMetrics.cagrAssets.text}</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {fmtFinVal(balanceMetrics.latest.assets)}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span
                  className={`font-mono font-semibold tabular-nums inline-flex items-center ${
                    balanceMetrics.latest.assetsGrowth.dir > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {balanceMetrics.latest.assetsGrowth.text} YoY
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-[11px] text-slate-500">asset expansion</span>
              </div>
            </div>

            {/* Stockholders Equity */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Stockholders Equity</span>
                <span className="font-mono text-[10px] text-slate-400">Net Worth</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {fmtFinVal(balanceMetrics.latest.equity)}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span
                  className={`font-mono font-semibold tabular-nums inline-flex items-center ${
                    balanceMetrics.latest.equityGrowth.dir > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {balanceMetrics.latest.equityGrowth.text} YoY
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-[11px] text-slate-500">shareholder equity</span>
              </div>
            </div>

            {/* Total Debt & Net Debt */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Total Debt / Net Debt</span>
                <span className="font-mono text-[10px] text-slate-400">Solvency</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {fmtFinVal(balanceMetrics.latest.debt)}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span className="font-mono text-slate-600 dark:text-slate-300">
                  Net Debt: {fmtFinVal(balanceMetrics.latest.netDebt)}
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-[11px] text-slate-500">borrowings</span>
              </div>
            </div>

            {/* Debt-to-Equity */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Debt / Equity Ratio</span>
                <span className="font-mono text-[10px] text-slate-400">Leverage</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {balanceMetrics.latest.debtToEquity != null
                  ? `${balanceMetrics.latest.debtToEquity.toFixed(2)}x`
                  : '—'}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span
                  className={`font-mono font-semibold ${
                    (balanceMetrics.latest.debtToEquity || 0) <= 0.6
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {(balanceMetrics.latest.debtToEquity || 0) <= 0.6 ? 'Conservative Leverage' : 'Moderate Leverage'}
                </span>
              </div>
            </div>
          </div>

          {/* Visual Capital Structure Breakdown Chart */}
          <div className="td-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Capital Structure & Solvency Trend
                </h3>
                <p className="text-[11px] text-slate-400">
                  Comparison of Assets, Shareholder Equity, and Total Debt across fiscal periods
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-blue-500" />
                  Total Assets
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                  Equity
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
                  Total Debt
                </span>
              </div>
            </div>

            <div className="pt-2 overflow-x-auto">
              <div className="min-w-[480px] grid grid-cols-4 gap-4">
                {balanceMetrics.periodsData.map((p) => {
                  const maxVal = Math.max(...balanceMetrics.periodsData.map((d) => d.assets || 1));
                  const aH = p.assets ? (p.assets / maxVal) * 110 : 0;
                  const eH = p.equity ? (p.equity / maxVal) * 110 : 0;
                  const dH = p.debt ? (p.debt / maxVal) * 110 : 0;

                  return (
                    <div
                      key={p.rawPeriod}
                      className="p-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 space-y-2 flex flex-col justify-between"
                    >
                      <div className="flex items-baseline justify-between">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                          {p.label}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          D/E {p.debtToEquity != null ? `${p.debtToEquity.toFixed(2)}x` : '—'}
                        </span>
                      </div>

                      <div className="h-28 flex items-end justify-center gap-2 pt-2 border-b border-slate-200 dark:border-slate-800">
                        <div className="flex flex-col items-center gap-1">
                          <div
                            className="w-5 bg-blue-500 rounded-t"
                            style={{ height: `${Math.max(4, aH)}px` }}
                            title={`Assets: ${fmtFinVal(p.assets)}`}
                          />
                          <span className="text-[9px] font-mono text-slate-400">Assets</span>
                        </div>
                        <div className="flex flex-col items-center gap-1">
                          <div
                            className="w-5 bg-emerald-500 rounded-t"
                            style={{ height: `${Math.max(4, eH)}px` }}
                            title={`Equity: ${fmtFinVal(p.equity)}`}
                          />
                          <span className="text-[9px] font-mono text-slate-400">Equity</span>
                        </div>
                        <div className="flex flex-col items-center gap-1">
                          <div
                            className="w-5 bg-amber-500 rounded-t"
                            style={{ height: `${Math.max(4, dH)}px` }}
                            title={`Debt: ${fmtFinVal(p.debt)}`}
                          />
                          <span className="text-[9px] font-mono text-slate-400">Debt</span>
                        </div>
                      </div>

                      <div className="space-y-1 text-[11px] pt-1 font-mono">
                        <div className="flex justify-between">
                          <span className="text-slate-400">Assets</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {fmtFinVal(p.assets)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Equity</span>
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {fmtFinVal(p.equity)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Book Val</span>
                          <span className="font-medium text-slate-600 dark:text-slate-300">
                            {p.bookValuePerShare != null ? `₹${p.bookValuePerShare.toFixed(1)}/sh` : '—'}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Core Balance Sheet Table */}
          <div className="td-card p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Core Balance Sheet & Solvency Table (₹ Crores)
            </h3>
            <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs font-mono text-left tabular-nums">
                <thead className="bg-slate-50 dark:bg-slate-900/80 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold text-slate-700 dark:text-slate-200 w-1/3">
                      Balance Sheet Item
                    </th>
                    {balanceMetrics.periodsData.map((p) => (
                      <th key={p.rawPeriod} className="py-2.5 px-3 text-right">
                        <div>{p.label}</div>
                        <div className="text-[10px] font-normal text-slate-400">{p.rawPeriod.slice(0, 10)}</div>
                      </th>
                    ))}
                    <th className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-200">Latest YoY</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {[
                    { label: 'Total Assets', get: (d: any) => d.assets, growth: balanceMetrics.latest.assetsGrowth, bold: true },
                    { label: 'Stockholders Equity (Net Worth)', get: (d: any) => d.equity, growth: balanceMetrics.latest.equityGrowth, bold: true },
                    { label: 'Total Debt', get: (d: any) => d.debt, growth: balanceMetrics.latest.debtGrowth },
                    { label: 'Net Debt (Debt - Cash)', get: (d: any) => d.netDebt },
                    { label: 'Working Capital', get: (d: any) => d.wc },
                    { label: 'Cash & Short-Term Investments', get: (d: any) => d.cash },
                    { label: 'Net Tangible Assets', get: (d: any) => d.tangible },
                    { label: 'Book Value Per Share (₹)', get: (d: any) => d.bookValuePerShare, isCr: false },
                  ].map((rowItem, idx) => (
                    <tr
                      key={idx}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-900/50 ${
                        rowItem.bold ? 'font-bold bg-slate-50/40 dark:bg-slate-900/30' : ''
                      }`}
                    >
                      <td className="py-2 px-3 text-slate-800 dark:text-slate-200 font-sans font-medium">
                        {rowItem.label}
                      </td>
                      {balanceMetrics.periodsData.map((p) => (
                        <td key={p.rawPeriod} className="py-2 px-3 text-right">
                          {fmtFinVal(rowItem.get(p), rowItem.isCr !== false)}
                        </td>
                      ))}
                      <td className="py-2 px-3 text-right">
                        {rowItem.growth ? (
                          <span
                            className={`font-semibold ${
                              rowItem.growth.dir > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : rowItem.growth.dir < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-400'
                            }`}
                          >
                            {rowItem.growth.text}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 3. CASH FLOW VIEW                                                         */}
      {/* ========================================================================= */}
      {page === 'nseCashflow' && cashflowMetrics && (
        <div className="space-y-4">
          {/* Executive KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {/* Operating Cash Flow */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Operating Cash Flow (OCF)</span>
                <span className="font-mono text-[10px] text-slate-400">3Y CAGR {cashflowMetrics.cagrOcf.text}</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {fmtFinVal(cashflowMetrics.latest.ocf)}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span
                  className={`font-mono font-semibold tabular-nums inline-flex items-center ${
                    cashflowMetrics.latest.ocfGrowth.dir > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {cashflowMetrics.latest.ocfGrowth.text} YoY
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-[11px] text-slate-500">core cash generation</span>
              </div>
            </div>

            {/* Capital Expenditure */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Capital Expenditure (CapEx)</span>
                <span className="font-mono text-[10px] text-slate-400">Reinvestment</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {fmtFinVal(cashflowMetrics.latest.capex)}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span className="font-mono text-slate-500">Capital Intensity</span>
                <span className="text-slate-400">·</span>
                <span className="text-[11px] text-slate-500">growth investments</span>
              </div>
            </div>

            {/* Free Cash Flow */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Free Cash Flow (FCF)</span>
                <span className="font-mono text-[10px] text-slate-400">OCF - CapEx</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {fmtFinVal(cashflowMetrics.latest.fcf)}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span
                  className={`font-mono font-semibold tabular-nums inline-flex items-center ${
                    cashflowMetrics.latest.fcfGrowth.dir > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {cashflowMetrics.latest.fcfGrowth.text} YoY
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-[11px] text-slate-500">net cash surplus</span>
              </div>
            </div>

            {/* End Cash Liquidity */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>End Cash Position</span>
                <span className="font-mono text-[10px] text-slate-400">Liquidity Buffer</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {fmtFinVal(cashflowMetrics.latest.endCash)}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span className="font-mono text-slate-600 dark:text-slate-300">Available Liquid Reserves</span>
              </div>
            </div>
          </div>

          {/* Visual Cash Flow Comparison Chart */}
          <div className="td-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Operating Cash Flow vs CapEx vs Free Cash Flow Trajectory
                </h3>
                <p className="text-[11px] text-slate-400">
                  Multi-period comparison of cash generation and discretionary surplus
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-blue-500" />
                  Operating CF
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
                  CapEx
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                  Free Cash Flow
                </span>
              </div>
            </div>

            <div className="pt-2 overflow-x-auto">
              <div className="min-w-[480px] grid grid-cols-4 gap-4">
                {cashflowMetrics.periodsData.map((p) => {
                  const maxVal = Math.max(...cashflowMetrics.periodsData.map((d) => d.ocf || 1));
                  const oH = p.ocf ? (p.ocf / maxVal) * 110 : 0;
                  const cH = p.capex ? (p.capex / maxVal) * 110 : 0;
                  const fH = p.fcf ? (Math.max(0, p.fcf) / maxVal) * 110 : 0;

                  return (
                    <div
                      key={p.rawPeriod}
                      className="p-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 space-y-2 flex flex-col justify-between"
                    >
                      <div className="flex items-baseline justify-between">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                          {p.label}
                        </span>
                        <span
                          className={`font-mono text-[10px] font-semibold tabular-nums ${
                            p.fcfGrowth.dir > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          FCF {p.fcfGrowth.text}
                        </span>
                      </div>

                      <div className="h-28 flex items-end justify-center gap-2 pt-2 border-b border-slate-200 dark:border-slate-800">
                        <div className="flex flex-col items-center gap-1">
                          <div
                            className="w-5 bg-blue-500 rounded-t"
                            style={{ height: `${Math.max(4, oH)}px` }}
                            title={`Operating CF: ${fmtFinVal(p.ocf)}`}
                          />
                          <span className="text-[9px] font-mono text-slate-400">OCF</span>
                        </div>
                        <div className="flex flex-col items-center gap-1">
                          <div
                            className="w-5 bg-amber-500 rounded-t"
                            style={{ height: `${Math.max(4, cH)}px` }}
                            title={`CapEx: ${fmtFinVal(p.capex)}`}
                          />
                          <span className="text-[9px] font-mono text-slate-400">CapEx</span>
                        </div>
                        <div className="flex flex-col items-center gap-1">
                          <div
                            className="w-5 bg-emerald-500 rounded-t"
                            style={{ height: `${Math.max(4, fH)}px` }}
                            title={`Free Cash Flow: ${fmtFinVal(p.fcf)}`}
                          />
                          <span className="text-[9px] font-mono text-slate-400">FCF</span>
                        </div>
                      </div>

                      <div className="space-y-1 text-[11px] pt-1 font-mono">
                        <div className="flex justify-between">
                          <span className="text-slate-400">OCF</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {fmtFinVal(p.ocf)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">FCF</span>
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {fmtFinVal(p.fcf)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Dividends</span>
                          <span className="font-medium text-slate-600 dark:text-slate-300">
                            {fmtFinVal(p.divPaid)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Core Cash Flow Table */}
          <div className="td-card p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Core Cash Flow Health Breakdown (₹ Crores)
            </h3>
            <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs font-mono text-left tabular-nums">
                <thead className="bg-slate-50 dark:bg-slate-900/80 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold text-slate-700 dark:text-slate-200 w-1/3">
                      Cash Flow Item
                    </th>
                    {cashflowMetrics.periodsData.map((p) => (
                      <th key={p.rawPeriod} className="py-2.5 px-3 text-right">
                        <div>{p.label}</div>
                        <div className="text-[10px] font-normal text-slate-400">{p.rawPeriod.slice(0, 10)}</div>
                      </th>
                    ))}
                    <th className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-200">Latest YoY</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {[
                    { label: 'Operating Cash Flow', get: (d: any) => d.ocf, growth: cashflowMetrics.latest.ocfGrowth, bold: true },
                    { label: 'Capital Expenditure (CapEx)', get: (d: any) => (d.capex != null ? -d.capex : null) },
                    { label: 'Free Cash Flow (FCF)', get: (d: any) => d.fcf, growth: cashflowMetrics.latest.fcfGrowth, bold: true },
                    { label: 'Financing Cash Flow', get: (d: any) => d.fin },
                    { label: 'Investing Cash Flow', get: (d: any) => d.inv },
                    { label: 'Cash Dividends Paid', get: (d: any) => (d.divPaid != null ? -d.divPaid : null) },
                    { label: 'End Cash Position', get: (d: any) => d.endCash, bold: true },
                  ].map((rowItem, idx) => (
                    <tr
                      key={idx}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-900/50 ${
                        rowItem.bold ? 'font-bold bg-slate-50/40 dark:bg-slate-900/30' : ''
                      }`}
                    >
                      <td className="py-2 px-3 text-slate-800 dark:text-slate-200 font-sans font-medium">
                        {rowItem.label}
                      </td>
                      {cashflowMetrics.periodsData.map((p) => (
                        <td key={p.rawPeriod} className="py-2 px-3 text-right">
                          {fmtFinVal(rowItem.get(p))}
                        </td>
                      ))}
                      <td className="py-2 px-3 text-right">
                        {rowItem.growth ? (
                          <span
                            className={`font-semibold ${
                              rowItem.growth.dir > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : rowItem.growth.dir < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-400'
                            }`}
                          >
                            {rowItem.growth.text}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. DIVIDENDS & CORPORATE ACTIONS VIEW                                      */}
      {/* ========================================================================= */}
      {page === 'nseActions' && actionsMetrics && (
        <div className="space-y-4">
          {/* Executive KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {/* Latest Dividend */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Latest Dividend</span>
                <span className="font-mono text-[10px] text-slate-400">Per Share</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {actionsMetrics.latestDiv ? `₹${actionsMetrics.latestDiv.div.toFixed(2)}` : '—'}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span className="font-mono text-slate-600 dark:text-slate-300">
                  Ex-Date: {actionsMetrics.latestDiv?.date || '—'}
                </span>
              </div>
            </div>

            {/* 1-Year YoY Hike */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>1-Year Dividend Hike</span>
                <span className="font-mono text-[10px] text-slate-400">YoY Increase</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {actionsMetrics.yoy1?.text || '—'}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span className="text-[11px] text-slate-500">annual payout growth</span>
              </div>
            </div>

            {/* 3Y & 5Y Dividend CAGR */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Dividend CAGR</span>
                <span className="font-mono text-[10px] text-slate-400">Multi-Year</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {actionsMetrics.cagr3?.text || '—'}
              </div>
              <div className="text-xs flex items-center gap-1">
                <span className="font-mono text-slate-600 dark:text-slate-300">
                  5Y CAGR: {actionsMetrics.cagr5?.text || '—'}
                </span>
              </div>
            </div>

            {/* Track Record & Splits */}
            <div className="td-card p-3.5 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Dividend Track Record</span>
                <span className="font-mono text-[10px] text-slate-400">Consistency</span>
              </div>
              <div className="font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {actionsMetrics.consecutiveYears} Years
              </div>
              <div className="text-xs flex items-center gap-1">
                <span className="font-mono text-slate-600 dark:text-slate-300">
                  {actionsMetrics.latestSplit ? `Split ${actionsMetrics.latestSplit.split}:1 (${actionsMetrics.latestSplit.date})` : 'No recent splits'}
                </span>
              </div>
            </div>
          </div>

          {/* Visual Annual Dividend Trajectory Chart */}
          <div className="td-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Annual Dividend Per Share (DPS) Expansion History
                </h3>
                <p className="text-[11px] text-slate-400">
                  Historical dividend payments per share (₹ INR) over consecutive fiscal years
                </p>
              </div>
              <span className="font-mono text-xs text-slate-400">
                {actionsMetrics.annualSeries.length} recorded dividend years
              </span>
            </div>

            <div className="pt-2 overflow-x-auto">
              <div className="min-w-[540px] flex items-end gap-3 h-36 pb-2 border-b border-slate-200 dark:border-slate-800">
                {actionsMetrics.annualSeries.slice(-12).map((yrItem) => {
                  const maxDiv = Math.max(...actionsMetrics.annualSeries.map((s) => s.total || 1));
                  const bH = (yrItem.total / maxDiv) * 110;

                  return (
                    <div key={yrItem.year} className="flex-1 flex flex-col items-center gap-1.5 group">
                      <div className="text-[10px] font-mono font-bold text-slate-700 dark:text-slate-300 group-hover:text-blue-500">
                        ₹{yrItem.total}
                      </div>
                      <div
                        className="w-full max-w-[28px] bg-emerald-500 dark:bg-emerald-600 rounded-t transition-all duration-300 group-hover:bg-blue-500"
                        style={{ height: `${Math.max(6, bH)}px` }}
                        title={`${yrItem.year}: ₹${yrItem.total} per share (${yrItem.growth.text} YoY)`}
                      />
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {yrItem.year}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Complete Chronological Actions Table */}
          <div className="td-card p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Corporate Actions, Dividends & Splits History ({actionsMetrics.allActions.length})
              </h3>
              <input
                type="search"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Search date or amount…"
                className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-48"
              />
            </div>

            <div className="overflow-x-auto max-h-[55vh] border border-slate-100 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs font-mono text-left tabular-nums">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900/90 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold text-slate-700 dark:text-slate-200">Execution Date</th>
                    <th className="py-2.5 px-3">Action Type</th>
                    <th className="py-2.5 px-3 text-right">Dividend Payout (₹/sh)</th>
                    <th className="py-2.5 px-3 text-right">Split Ratio</th>
                    <th className="py-2.5 px-3 text-right">YoY Hike</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {actionsMetrics.allActions
                    .filter(
                      (act) =>
                        !searchFilter ||
                        act.date.includes(searchFilter) ||
                        String(act.div).includes(searchFilter) ||
                        String(act.split).includes(searchFilter)
                    )
                    .map((act, i) => {
                      const isSplit = act.split > 0;
                      return (
                        <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                          <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">
                            {act.date}
                          </td>
                          <td className="py-2 px-3">
                            <span
                              className={`font-semibold ${
                                isSplit
                                  ? 'text-indigo-600 dark:text-indigo-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {isSplit ? 'Stock Split' : 'Dividend'}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-slate-900 dark:text-slate-100">
                            {act.div > 0 ? `₹${act.div.toFixed(2)}` : '—'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {act.split > 0 ? `${act.split}:1` : '—'}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-500">
                            {act.div > 0 ? 'Regular' : 'Corporate Action'}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 5. COMPLETE STATEMENT RAW LINE-ITEM EXPLORER                                */}
      {/* ========================================================================= */}
      {page !== 'nseActions' && rows.length > 0 && (
        <details className="td-card p-4 space-y-3">
          <summary className="text-xs font-semibold cursor-pointer text-slate-700 dark:text-slate-200 flex items-center justify-between">
            <span>
              Complete Statement Line-Items Explorer ({rows.length} lines) · All Yahoo Finance Fields
            </span>
            <span className="text-[11px] font-mono text-slate-400">Click to expand complete raw records</span>
          </summary>

          <div className="pt-2 space-y-2">
            <input
              type="search"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Search line-items (e.g. Unusual Items, Working Capital, Depreciation)…"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-full sm:w-80"
            />

            <div className="overflow-x-auto max-h-[60vh] border border-slate-100 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs font-mono text-left tabular-nums">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900/90 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold text-slate-700 dark:text-slate-200 w-2/5">
                      Field Name
                    </th>
                    {periods.map((p) => (
                      <th key={p} className="py-2.5 px-3 text-right">
                        <div>{formatPeriodLabel(p)}</div>
                        <div className="text-[10px] font-normal text-slate-400">{p.slice(0, 10)}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {rows
                    .filter(
                      (r) =>
                        !searchFilter ||
                        String(r.field || '')
                          .toLowerCase()
                          .includes(searchFilter.toLowerCase())
                    )
                    .map((r, ri) => (
                      <tr key={ri} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                        <td className="py-1.5 px-3 font-sans font-medium text-slate-700 dark:text-slate-300">
                          {r.field}
                        </td>
                        {periods.map((p) => {
                          const val = parseFinVal(r[p]);
                          return (
                            <td key={p} className="py-1.5 px-3 text-right">
                              {val != null ? fmtFinVal(val) : r[p] || '—'}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </details>
      )}
    </div>
  );
};
