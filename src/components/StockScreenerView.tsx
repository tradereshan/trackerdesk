import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  Briefcase,
  ChevronDown,
  Download,
  Play,
  Plus,
  RefreshCw,
  Save,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { postTradingViewScan } from '../services/marketApi';
import { PageSheetTable, SimPrefillTarget } from '../types';
import { useAppData } from '../contexts/AppDataContext';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { downloadLocal, istStamp } from '../utils/format';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    XLSX?: any;
  }
}

type FieldType = 'cr' | 'num' | 'big' | 'n1' | 'n2' | 'pct' | 'str' | 'raw';

interface ScreenerField {
  short: string;
  key: string;
  title: string;
  type: FieldType;
  group: string;
  aliases: string[];
  align?: 'l';
}

interface DerivedField {
  key: string;
  title: string;
  formula: (r: Record<string, any>) => number | null;
  needed: string[];
  aliases: string[];
}

interface ColDef {
  key: string;
  title: string;
  type: FieldType;
  align?: 'l';
}

const F_RAW: [string, string, string, FieldType, string, ...string[]][] = [
  ['mcap', 'market_cap_basic', 'Mcap ₹Cr', 'cr', 'Size', 'market capitalization', 'market cap', 'mcap'],
  ['price', 'close', 'Price', 'num', 'Size', 'current price', 'price', 'cmp'],
  ['vol', 'volume', 'Volume', 'big', 'Volume', 'volume'],
  ['avgvol10', 'average_volume_10d_calc', 'Avg vol 10d', 'big', 'Volume', 'average volume 10d', 'avg volume 10d'],
  ['avgvol30', 'average_volume_30d_calc', 'Avg vol 30d', 'big', 'Volume', 'average volume 30d', 'avg volume 30d', 'average volume'],
  ['relvol', 'relative_volume_10d_calc', 'Rel vol', 'n2', 'Volume', 'relative volume'],
  ['pe', 'price_earnings_ttm', 'P/E', 'n1', 'Valuation', 'price to earning', 'pe', 'p/e'],
  ['pb', 'price_book_fq', 'P/B', 'n1', 'Valuation', 'price to book value', 'price to book', 'pb', 'p/b'],
  ['ps', 'price_sales_current', 'P/S', 'n2', 'Valuation', 'price to sales', 'ps', 'p/s'],
  ['pfcf', 'price_free_cash_flow_ttm', 'P/FCF', 'n1', 'Valuation', 'price to free cash flow', 'pfcf'],
  ['peg', 'price_earnings_growth_ttm', 'PEG', 'n2', 'Valuation', 'peg', 'peg ratio'],
  ['eve', 'enterprise_value_ebitda_ttm', 'EV/EBITDA', 'n1', 'Valuation', 'ev/ebitda', 'ev to ebitda'],
  ['dy', 'dividends_yield', 'Div yield %', 'n2', 'Valuation', 'dividend yield', 'dy'],
  ['eps', 'earnings_per_share_basic_ttm', 'EPS', 'n2', 'Valuation', 'eps', 'earnings per share'],
  ['roe', 'return_on_equity', 'ROE %', 'n1', 'Returns', 'return on equity', 'roe'],
  ['roa', 'return_on_assets', 'ROA %', 'n1', 'Returns', 'return on assets', 'roa'],
  ['roce', 'return_on_invested_capital', 'ROCE %', 'n1', 'Returns', 'return on capital employed', 'roce', 'return on invested capital', 'roic'],
  ['opm', 'operating_margin', 'OPM %', 'n1', 'Margins', 'opm', 'operating margin'],
  ['npm', 'net_margin', 'NPM %', 'n1', 'Margins', 'npm', 'net margin', 'net profit margin'],
  ['gm', 'gross_margin', 'Gross margin %', 'n1', 'Margins', 'gross margin'],
  ['sg', 'total_revenue_yoy_growth_ttm', 'Sales g %', 'pct', 'Growth', 'sales growth', 'revenue growth'],
  ['pg', 'earnings_per_share_diluted_yoy_growth_ttm', 'Profit g %', 'pct', 'Growth', 'profit growth', 'eps growth'],
  ['sgq', 'total_revenue_qoq_growth_fq', 'Sales QoQ %', 'pct', 'Growth', 'sales growth qoq', 'revenue growth qoq'],
  ['pgq', 'earnings_per_share_diluted_qoq_growth_fq', 'Profit QoQ %', 'pct', 'Growth', 'profit growth qoq', 'eps growth qoq'],
  ['de', 'debt_to_equity', 'Debt/Eq', 'n2', 'Balance sheet', 'debt to equity', 'debt/equity', 'de'],
  ['cr', 'current_ratio', 'Curr ratio', 'n2', 'Balance sheet', 'current ratio'],
  ['qr', 'quick_ratio', 'Quick ratio', 'n2', 'Balance sheet', 'quick ratio'],
  ['altz', 'altman_z_score_ttm', 'Altman Z', 'n2', 'Quality', 'altman z', 'altman z score'],
  ['pio', 'piotroski_f_score_ttm', 'Piotroski', 'n1', 'Quality', 'piotroski', 'piotroski score', 'piotroski f score'],
  ['chg', 'change', 'Chg %', 'pct', 'Price move', 'change', 'day change'],
  ['r1w', 'Perf.W', '1W %', 'pct', 'Price move', '1 week return', '1w return'],
  ['r1m', 'Perf.1M', '1M %', 'pct', 'Price move', '1 month return', 'return over 1month', '1m return'],
  ['r3m', 'Perf.3M', '3M %', 'pct', 'Price move', '3 month return', 'return over 3months', '3m return'],
  ['r6m', 'Perf.6M', '6M %', 'pct', 'Price move', '6 month return', 'return over 6months', '6m return'],
  ['rytd', 'Perf.YTD', 'YTD %', 'pct', 'Price move', 'ytd return', 'return ytd'],
  ['r1y', 'Perf.Y', '1Y %', 'pct', 'Price move', '1 year return', 'return over 1year', '1y return'],
  ['r3y', 'Perf.3Y', '3Y %', 'pct', 'Price move', '3 year return', 'return over 3years', '3y return'],
  ['r5y', 'Perf.5Y', '5Y %', 'pct', 'Price move', '5 year return', 'return over 5years', '5y return'],
  ['hi52', 'price_52_week_high', '52W high', 'num', 'Price move', '52 week high', 'high 52 week'],
  ['lo52', 'price_52_week_low', '52W low', 'num', 'Price move', '52 week low', 'low 52 week'],
  ['rall', 'Perf.All', 'All-time %', 'pct', 'Price move', 'all time return', 'return all time'],
  ['r10y', 'Perf.10Y', '10Y %', 'pct', 'Price move', '10 year return', 'return over 10years', '10y return'],
  ['cfo', 'change_from_open', 'Chg from open %', 'pct', 'Price move', 'change from open'],
  ['gap', 'gap', 'Gap %', 'pct', 'Price move', 'gap', 'gap up'],
  ['ath', 'High.All', 'All-time high', 'num', 'Price move', 'all time high'],
  ['atl', 'Low.All', 'All-time low', 'num', 'Price move', 'all time low'],
  ['dhi', 'high', 'Day high', 'num', 'Price move', 'day high'],
  ['dlo', 'low', 'Day low', 'num', 'Price move', 'day low'],
  ['vold', 'Volatility.D', 'Volatility D %', 'n2', 'Technical', 'volatility day', 'volatility d'],
  ['volw', 'Volatility.W', 'Volatility W %', 'n2', 'Technical', 'volatility week', 'volatility w'],
  ['volm', 'Volatility.M', 'Volatility M %', 'n2', 'Technical', 'volatility month', 'volatility m'],
  ['rsi', 'RSI', 'RSI', 'n1', 'Technical', 'rsi'],
  ['adx', 'ADX', 'ADX', 'n1', 'Technical', 'adx'],
  ['macd', 'MACD.macd', 'MACD', 'n2', 'Technical', 'macd'],
  ['macds', 'MACD.signal', 'MACD sig', 'n2', 'Technical', 'macd signal'],
  ['stk', 'Stoch.K', 'Stoch K', 'n1', 'Technical', 'stochastic k', 'stoch k'],
  ['cci', 'CCI20', 'CCI 20', 'n1', 'Technical', 'cci'],
  ['atr', 'ATR', 'ATR', 'n2', 'Technical', 'atr'],
  ['sma20', 'SMA20', 'SMA 20', 'num', 'Technical', 'sma20', 'sma 20', '20 dma'],
  ['sma50', 'SMA50', 'SMA 50', 'num', 'Technical', 'sma50', 'sma 50', '50 dma'],
  ['sma200', 'SMA200', 'SMA 200', 'num', 'Technical', 'sma200', 'sma 200', '200 dma'],
  ['ema20', 'EMA20', 'EMA 20', 'num', 'Technical', 'ema20', 'ema 20'],
  ['ema50', 'EMA50', 'EMA 50', 'num', 'Technical', 'ema50', 'ema 50'],
  ['ema200', 'EMA200', 'EMA 200', 'num', 'Technical', 'ema200', 'ema 200'],
  ['rating', 'Recommend.All', 'Tech rating', 'n2', 'Technical', 'technical rating', 'rating'],
  ['beta', 'beta_1_year', 'Beta', 'n2', 'Other', 'beta'],
];

const F: ScreenerField[] = F_RAW.map(([short, key, title, type, group, ...aliases]) => ({
  short,
  key,
  title,
  type,
  group,
  aliases,
}));

const TEXT_FIELDS: ScreenerField[] = [
  { short: 'sector', key: 'sector', title: 'Sector', type: 'str', group: 'Text', aliases: ['sector'], align: 'l' },
  { short: 'industry', key: 'industry', title: 'Industry', type: 'str', group: 'Text', aliases: ['industry'], align: 'l' },
];

const INDEXES: Record<string, string> = {
  'nifty 50': 'NSE;NIFTY',
  nifty: 'NSE;NIFTY',
  'nifty next 50': 'NSE;NIFTYJR',
  'nifty 100': 'NSE;CNX100',
  'nifty 200': 'NSE;CNX200',
  'nifty 500': 'NSE;CNX500',
  'nifty midcap 100': 'NSE;CNXMIDCAP',
  'nifty smallcap 100': 'NSE;CNXSMALLCAP',
  'nifty bank': 'NSE;BANKNIFTY',
  'bank nifty': 'NSE;BANKNIFTY',
  'nifty it': 'NSE;CNXIT',
  'nifty pharma': 'NSE;CNXPHARMA',
  'nifty auto': 'NSE;CNXAUTO',
  'nifty fmcg': 'NSE;CNXFMCG',
  'nifty metal': 'NSE;CNXMETAL',
  'nifty energy': 'NSE;CNXENERGY',
  sensex: 'BSE;SENSEX',
  'nifty midcap 150': 'NSE;NIFTYMIDCAP150',
  'nifty midcap 50': 'NSE;NIFTYMIDCAP50',
  'nifty smallcap 250': 'NSE;NIFTYSMLCAP250',
  'nifty smallcap 50': 'NSE;NIFTYSMLCAP50',
  'nifty microcap 250': 'NSE;NIFTYMICROCAP250',
  'nifty largemidcap 250': 'NSE;NIFTYLARGEMID250',
  'nifty total market': 'NSE;NIFTYTOTALMCAP',
  'nifty financial services': 'NSE;CNXFINANCE',
  'nifty realty': 'NSE;CNXREALTY',
  'nifty psu bank': 'NSE;CNXPSUBANK',
  'nifty media': 'NSE;CNXMEDIA',
  'nifty infra': 'NSE;CNXINFRA',
};

const DER: DerivedField[] = [
  {
    key: 'd_h52',
    title: 'Down 52W hi %',
    formula: (r) => (r.price_52_week_high > 0 ? (1 - r.close / r.price_52_week_high) * 100 : null),
    needed: ['close', 'price_52_week_high'],
    aliases: ['down from 52 week high', 'down from 52w high', 'down from high'],
  },
  {
    key: 'd_l52',
    title: 'Up 52W lo %',
    formula: (r) => (r.price_52_week_low > 0 ? (r.close / r.price_52_week_low - 1) * 100 : null),
    needed: ['close', 'price_52_week_low'],
    aliases: ['up from 52 week low', 'up from 52w low', 'up from low'],
  },
  {
    key: 'd_ath',
    title: 'Down ATH %',
    formula: (r) => (r['High.All'] > 0 ? (1 - r.close / r['High.All']) * 100 : null),
    needed: ['close', 'High.All'],
    aliases: ['down from all time high', 'down from ath'],
  },
  {
    key: 'd_atl',
    title: 'Up ATL %',
    formula: (r) => (r['Low.All'] > 0 ? (r.close / r['Low.All'] - 1) * 100 : null),
    needed: ['close', 'Low.All'],
    aliases: ['up from all time low', 'up from atl'],
  },
];

const ALIAS: Record<string, ScreenerField> = {};
F.forEach((f) => f.aliases.forEach((a) => (ALIAS[a] = f)));
TEXT_FIELDS.forEach((t) => t.aliases.forEach((a) => (ALIAS[a] = t)));

const DEF: Record<string, ColDef> = {};
F.forEach((f) => (DEF[f.key] = { key: f.key, title: f.title, type: f.type }));
TEXT_FIELDS.forEach((t) => (DEF[t.key] = { key: t.key, title: t.title, type: t.type, align: 'l' }));
DER.forEach((d) => (DEF[d.key] = { key: d.key, title: d.title, type: 'n1' }));

const DERMAP: Record<string, DerivedField> = {};
DER.forEach((d) => d.aliases.forEach((a) => (DERMAP[a] = d)));

const DEFAULT_COLS: ColDef[] = [
  { key: 'name', title: 'Symbol', type: 'str', align: 'l' },
  { key: 'description', title: 'Name', type: 'str', align: 'l' },
  { key: 'close', title: 'Price', type: 'num' },
  { key: 'change', title: 'Chg %', type: 'pct' },
  { key: 'market_cap_basic', title: 'Mcap ₹Cr', type: 'cr' },
  { key: 'price_earnings_ttm', title: 'P/E', type: 'n1' },
  { key: 'price_book_fq', title: 'P/B', type: 'n1' },
  { key: 'return_on_equity', title: 'ROE %', type: 'n1' },
  { key: 'return_on_invested_capital', title: 'ROCE %', type: 'n1' },
  { key: 'debt_to_equity', title: 'Debt/Eq', type: 'n2' },
  { key: 'dividends_yield', title: 'Div %', type: 'n2' },
  { key: 'total_revenue_yoy_growth_ttm', title: 'Sales g %', type: 'pct' },
  { key: 'earnings_per_share_diluted_yoy_growth_ttm', title: 'Profit g %', type: 'pct' },
  { key: 'net_margin', title: 'NPM %', type: 'n1' },
  { key: 'Perf.Y', title: '1Y %', type: 'pct' },
  { key: 'd_h52', title: 'Down 52W hi %', type: 'n1' },
  { key: 'd_l52', title: 'Up 52W lo %', type: 'n1' },
  { key: 'RSI', title: 'RSI', type: 'n1' },
  { key: 'sector', title: 'Sector', type: 'str', align: 'l' },
];

const PRE: [string, string][] = [
  ['Quality compounders', 'Return on equity > 15 AND Debt to equity < 0.5 AND Profit growth > 10 AND Market capitalization > 2000'],
  ['Value picks', 'Price to earning < 15 AND Price to book value < 2 AND Return on equity > 12 AND Market capitalization > 1000'],
  ['Growth', 'Sales growth > 20 AND Profit growth > 20 AND Market capitalization > 1000'],
  ['Dividend payers', 'Dividend yield > 3 AND Price to earning < 25 AND Debt to equity < 1 AND Market capitalization > 1000'],
  ['Low debt', 'Debt to equity < 0.1 AND Return on equity > 10 AND Market capitalization > 500'],
  ['Momentum', '3 month return > 20 AND RSI > 55 AND Market capitalization > 1000'],
  ['Small cap quality', 'Market capitalization > 500 AND Market capitalization < 5000 AND Return on equity > 15 AND Price to earning < 25'],
  ['Large caps', 'Market capitalization > 100000'],
  ['Oversold quality', 'RSI < 35 AND Return on equity > 15 AND Market capitalization > 2000'],
  ['Strong fundamentals (Piotroski)', 'Piotroski >= 7 AND Return on equity > 12 AND Debt to equity < 1 AND Market capitalization > 1000'],
  ['Growth at fair price', 'PEG < 1 AND Profit growth > 15 AND Price to earning < 30 AND Market capitalization > 1000'],
  ['High margins', 'Operating margin > 25 AND Net profit margin > 15 AND Return on equity > 15 AND Market capitalization > 1000'],
  ['Uptrend (experimental)', 'Price > SMA 50 AND SMA 50 > SMA 200 AND RSI > 50 AND Market capitalization > 1000'],
  ['Volume spike', 'Relative volume > 2 AND Market capitalization > 1000 AND Day change > 2'],
  ['Long-term winners', '5 year return > 100 AND Return on equity > 15 AND Market capitalization > 2000'],
  ['Nifty 50 cheap', 'Index = Nifty 50 AND Price to earning < 20'],
  ['Nifty 500 quality', 'Index = Nifty 500 AND Return on equity > 15 AND Debt to equity < 0.5'],
  ['Near 52-week high', 'Down from 52 week high < 5 AND Market capitalization > 1000'],
  ['Bounce from 52-week low', 'Up from 52 week low < 15 AND 1 month return > 5 AND Market capitalization > 500'],
  ['Deep fall from 52W high', 'Down from 52 week high > 40 AND Return on equity > 12 AND Market capitalization > 1000'],
  ['Strong across 1W / 1M / 3M', 'Day change > 0 AND 1 week return > 2 AND 1 month return > 5 AND 3 month return > 10 AND Market capitalization > 1000'],
  ['Weak across 1W / 1M / 3M', 'Day change < 0 AND 1 week return < -2 AND 1 month return < -5 AND 3 month return < -10 AND Market capitalization > 1000'],
  ['Gap-up today', 'Gap > 2 AND Market capitalization > 1000'],
  ['Near all-time high', 'Down from all time high < 3 AND Market capitalization > 1000'],
];

const GROUPS: [string, string][] = [
  ['Index: All', ''],
  ['Nifty 50', 'NSE;NIFTY'],
  ['Nifty Next 50', 'NSE;NIFTYJR'],
  ['Nifty 100', 'NSE;CNX100'],
  ['Nifty 200', 'NSE;CNX200'],
  ['Nifty 500', 'NSE;CNX500'],
  ['Nifty Midcap 50', 'NSE;NIFTYMIDCAP50'],
  ['Nifty Midcap 100', 'NSE;CNXMIDCAP'],
  ['Nifty Midcap 150', 'NSE;NIFTYMIDCAP150'],
  ['Nifty LargeMidcap 250', 'NSE;NIFTYLARGEMID250'],
  ['Nifty Smallcap 50', 'NSE;NIFTYSMLCAP50'],
  ['Nifty Smallcap 100', 'NSE;CNXSMALLCAP'],
  ['Nifty Smallcap 250', 'NSE;NIFTYSMLCAP250'],
  ['Nifty Microcap 250', 'NSE;NIFTYMICROCAP250'],
  ['Nifty Total Market', 'NSE;NIFTYTOTALMCAP'],
  ['Nifty Bank', 'NSE;BANKNIFTY'],
  ['Nifty IT', 'NSE;CNXIT'],
  ['Nifty Pharma', 'NSE;CNXPHARMA'],
  ['Nifty Auto', 'NSE;CNXAUTO'],
  ['Nifty FMCG', 'NSE;CNXFMCG'],
  ['Nifty Metal', 'NSE;CNXMETAL'],
  ['Nifty Energy', 'NSE;CNXENERGY'],
  ['Nifty Financial Services', 'NSE;CNXFINANCE'],
  ['Nifty Realty', 'NSE;CNXREALTY'],
  ['Nifty PSU Bank', 'NSE;CNXPSUBANK'],
  ['Sensex', 'BSE;SENSEX'],
];

const CAPS: Record<string, [number | null, number | null] | null> = {
  '': null,
  large: [2e11, null],
  mid: [5e10, 2e11],
  small: [5e9, 5e10],
  micro: [null, 5e9],
};

const OPS: Record<string, string> = {
  '>': 'greater',
  '<': 'less',
  '>=': 'egreater',
  '<=': 'eless',
  '=': 'equal',
  '!=': 'nequal',
};

const MINE_STORAGE_KEY = 'ind-screens-v1';
const SCREENER_ALERT_RULES_KEY = 'ind-screener-alert-rules-v1';

interface ScreenerAlertRule {
  id: string;
  name: string;
  query: string;
  capBucket: string;
  groupCode: string;
  nseOnly: boolean;
  active: boolean;
  lastCheckedAt: number;
  lastMatches: string[];
  newHits: string[];
}

const cmpVal = (a: number, op: string, b: number) =>
  op === '>'
    ? a > b
    : op === '<'
      ? a < b
      : op === '>='
        ? a >= b
        : op === '<='
          ? a <= b
          : op === '='
            ? a === b
            : a !== b;

const nf = (v: unknown, d: number) =>
  v == null || v === '' || !Number.isFinite(Number(v))
    ? '—'
    : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });

const fmtBigIn = (v: unknown) => {
  const n = Number(v);
  if (v == null || v === '' || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e7) return (n / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  if (a >= 1e5) return (n / 1e5).toFixed(1) + 'L';
  if (a >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
};

function parseQuery(text: string) {
  const parts = text
    .split(/\bAND\b/i)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!parts.length) throw new Error('Enter at least one condition.');
  const filters: { left: string; operation: string; right: string | number }[] = [];
  const sets: string[] = [];
  const used: string[] = [];
  const local: { key: string; op: string; n: number }[] = [];
  const base: string[] = [];

  for (const p of parts) {
    const m = /^(.+?)\s*(>=|<=|!=|>|<|=)\s*(.+)$/.exec(p);
    if (!m) throw new Error(`Cannot read condition: "${p}". Use the form Field > value.`);
    const name = m[1].trim().toLowerCase().replace(/\s+/g, ' ');
    const op = m[2];
    const val = m[3].trim();

    if (name === 'index') {
      if (op !== '=') throw new Error('Use = with Index, e.g. Index = Nifty 50.');
      const code = INDEXES[val.toLowerCase().replace(/\s+/g, ' ')] || (val.includes(';') ? val.toUpperCase() : null);
      if (!code) {
        throw new Error(
          `Unknown index "${val}". Try Nifty 50, Nifty 500, Nifty Bank, Sensex, or a raw code like NSE;CNX500.`
        );
      }
      sets.push('SYML:' + code);
      continue;
    }

    const dd = DERMAP[name];
    if (dd) {
      const n = parseFloat(val.replace(/,/g, ''));
      if (!Number.isFinite(n)) throw new Error(`"${val}" is not a number in "${p}".`);
      local.push({ key: dd.key, op, n });
      used.push(dd.key);
      dd.needed.forEach((x) => base.push(x));
      continue;
    }

    const f = ALIAS[name];
    if (!f) throw new Error(`Unknown field "${m[1].trim()}". Open "Fields & Import" to browse supported fields.`);
    if (f.key === 'sector' || f.key === 'industry') {
      if (op !== '=' && op !== '!=') throw new Error(`Use = or != with ${m[1].trim()}.`);
      filters.push({ left: f.key, operation: OPS[op], right: val.replace(/^["']|["']$/g, '') });
      used.push(f.key);
      continue;
    }
    used.push(f.key);
    const other = ALIAS[val.toLowerCase().replace(/\s+/g, ' ')];
    if (other && other.key !== 'sector' && other.key !== 'industry') {
      filters.push({ left: f.key, operation: OPS[op], right: other.key });
      used.push(other.key);
      continue;
    }
    let n = parseFloat(val.replace(/,/g, ''));
    if (!Number.isFinite(n)) throw new Error(`"${val}" is not a number or a known field in "${p}".`);
    if (f.short === 'mcap') n = n * 1e7; // Rs crore -> rupees
    filters.push({ left: f.key, operation: OPS[op], right: n });
  }
  return { filters, sets, used, local, base };
}

function parseDelimited(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const delim = first.includes('\t') ? '\t' : ',';
  const out: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          q = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      q = true;
    } else if (ch === delim) {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur);
      cur = '';
      out.push(row);
      row = [];
    } else {
      cur += ch;
    }
  }
  if (cur !== '' || row.length) {
    row.push(cur);
    out.push(row);
  }
  return out.filter((r) => r.some((c) => String(c).trim() !== ''));
}

async function ensureXlsx() {
  if (window.XLSX) return;
  await new Promise<void>((res, rej) => {
    const s = document.createElement('script');
    s.crossOrigin = 'anonymous';
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
    s.onload = () => res();
    s.onerror = () => rej(new Error('Could not load Excel reader. Save file as CSV and import instead.'));
    document.head.appendChild(s);
  });
}

interface StockScreenerProps {
  onSelectSymbol?: (symbol: string, src?: 'nse' | 'yf') => void;
  onSimulateSymbol?: (prefill: SimPrefillTarget) => void;
  onToast?: (msg: string) => void;
}

export const StockScreenerView: React.FC<StockScreenerProps> = ({
  onSelectSymbol,
  onSimulateSymbol,
  onToast,
}) => {
  const { watchlist, addWatchlistItem, addHolding, addSimAlert } = useAppData();
  const [preIdx, setPreIdx] = useState<string>('0');
  const [mineList, setMineList] = useState<[string, string][]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(MINE_STORAGE_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [mineIdx, setMineIdx] = useState<string>('');
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');

  const [alertRules, setAlertRules] = useState<ScreenerAlertRule[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(SCREENER_ALERT_RULES_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [checkingRules, setCheckingRules] = useState(false);

  const [queryText, setQueryText] = useState(PRE[0][1]);
  const [capBucket, setCapBucket] = useState('');
  const [groupCode, setGroupCode] = useState('');
  const [nseOnly, setNseOnly] = useState(true);
  const [proxyPrefix, setProxyPrefix] = useState('');

  const [openPop, setOpenPop] = useState<'none' | 'query' | 'more'>('none');
  const [pasteText, setPasteText] = useState('');

  const [rows, setRows] = useState<Record<string, any>[]>([]);
  const [cols, setCols] = useState<ColDef[]>(DEFAULT_COLS);
  const [lastScan, setLastScan] = useState(false);
  const [focusSet, setFocusSet] = useState<Set<string>>(new Set());
  const [expandedMobile, setExpandedMobile] = useState(false);

  const [sortKey, setSortKey] = useState<string | null>('market_cap_basic');
  const [sortDir, setSortDir] = useState<number>(-1);
  const [srvSort, setSrvSort] = useState<{ key: string; dir: number }>({
    key: 'market_cap_basic',
    dir: -1,
  });

  const [running, setRunning] = useState(false);
  const [statusText, setStatusText] = useState('Choose a prebuilt screen or write a query, then click Run.');
  const [statusErr, setStatusErr] = useState(false);
  const [metaText, setMetaText] = useState('');

  const scanCacheRef = useRef<Map<string, { rows: Record<string, any>[]; at: number }>>(new Map());
  const popWrapRef = useRef<HTMLDivElement>(null);

  const watchlistSet = useMemo(() => {
    const s = new Set<string>();
    for (const w of watchlist) s.add(w.symbol.toUpperCase());
    return s;
  }, [watchlist]);

  const persistAlertRules = useCallback((next: ScreenerAlertRule[]) => {
    setAlertRules(next);
    try {
      localStorage.setItem(SCREENER_ALERT_RULES_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (popWrapRef.current && !popWrapRef.current.contains(e.target as Node)) {
        setOpenPop('none');
      }
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  const fieldGroups = useMemo(() => {
    const g: Record<string, string[]> = {};
    F.forEach((f) => {
      (g[f.group] = g[f.group] || []).push(f.aliases[0]);
    });
    g.Calculated = DER.map((d) => d.aliases[0]);
    g.Text = TEXT_FIELDS.map((t) => t.aliases[0]);
    g.Index = ['index'];
    return Object.entries(g);
  }, []);

  const runScan = useCallback(
    async (
      force = false,
      overrideQuery?: string,
      overrideSrv?: { key: string; dir: number },
      overrideCap?: string,
      overrideGrp?: string,
      overrideNse?: boolean
    ) => {
      const qStr = overrideQuery ?? queryText;
      const sKey = overrideSrv?.key ?? srvSort.key;
      const sDir = overrideSrv?.dir ?? srvSort.dir;
      const capVal = overrideCap ?? capBucket;
      const grpVal = overrideGrp ?? groupCode;
      const isNse = overrideNse ?? nseOnly;

      let parsed;
      try {
        parsed = parseQuery(qStr);
      } catch (e: unknown) {
        setStatusText(e instanceof Error ? e.message : String(e));
        setStatusErr(true);
        return;
      }

      setFocusSet(new Set(parsed.used));
      const filters = [...parsed.filters];
      const cap = CAPS[capVal];
      if (cap) {
        if (cap[0] != null) filters.push({ left: 'market_cap_basic', operation: 'egreater', right: cap[0] });
        if (cap[1] != null) filters.push({ left: 'market_cap_basic', operation: 'less', right: cap[1] });
      }
      if (isNse) filters.push({ left: 'exchange', operation: 'equal', right: 'NSE' });
      filters.push({ left: 'type', operation: 'equal', right: 'stock' });

      const sets = parsed.sets.length ? parsed.sets : grpVal ? ['SYML:' + grpVal] : [];
      const extra = [...new Set(parsed.used)]
        .filter((f) => !DEFAULT_COLS.some((c) => c.key === f) && DEF[f])
        .map((f) => DEF[f]);
      const colsNow = DEFAULT_COLS.slice(0, -1).concat(extra, [DEFAULT_COLS[DEFAULT_COLS.length - 1]]);
      const fields = [
        ...new Set([
          ...colsNow.map((c) => c.key).filter((k) => !k.startsWith('d_')),
          'close',
          'price_52_week_high',
          'price_52_week_low',
          ...parsed.base,
          'currency',
        ]),
      ];
      const symbols = sets.length ? { symbolset: sets, query: { types: [] } } : { query: { types: [] }, tickers: [] };
      const mkBody = (range: [number, number]) =>
        JSON.stringify({
          columns: fields,
          filter: filters,
          ignore_unknown_fields: true,
          options: { lang: 'en' },
          range,
          sort: { sortBy: sKey, sortOrder: sDir > 0 ? 'asc' : 'desc' },
          markets: ['india'],
          symbols,
        });

      const cacheKey = mkBody([0, 1000]) + JSON.stringify(parsed.local) + proxyPrefix;
      const hit = scanCacheRef.current.get(cacheKey);
      if (!force && hit) {
        setRows(hit.rows);
        setCols(colsNow);
        setLastScan(true);
        setSortKey(sKey);
        setSortDir(sDir);
        setStatusText(`${hit.rows.length} matches (cached)`);
        setStatusErr(false);
        setMetaText(`TradingView · ${istStamp(hit.at)} (cached)`);
        return;
      }

      setRunning(true);
      setStatusText('Running…');
      setStatusErr(false);
      try {
        let raw: any[] = [];
        const maxPages = parsed.local.length ? 3 : 1;
        for (let p = 0; p < maxPages; p++) {
          const j = await postTradingViewScan(
            'https://scanner.tradingview.com/india/scan',
            mkBody([p * 1000, p * 1000 + 1000]),
            proxyPrefix
          );
          const part = Array.isArray(j?.data) ? j.data : [];
          raw = raw.concat(part);
          if (part.length < 1000) break;
          setStatusText(`Running… ${raw.length} rows so far`);
        }
        let list = raw.map((x) => {
          const o: Record<string, any> = { full: x.s };
          fields.forEach((f, i) => {
            o[f] = x.d?.[i];
          });
          DER.forEach((d) => {
            o[d.key] = d.formula(o);
          });
          return o;
        });
        if (parsed.local.length) {
          list = list.filter((o) => parsed.local.every((c) => o[c.key] != null && cmpVal(o[c.key], c.op, c.n)));
        }
        const now = Date.now();
        scanCacheRef.current.set(cacheKey, { rows: list, at: now });
        setRows(list);
        setCols(colsNow);
        setLastScan(true);
        setSortKey(sKey);
        setSortDir(sDir);
        setMetaText(`TradingView · ${istStamp(now)}`);
        setStatusText(
          list.length
            ? `${list.length} matches${parsed.local.length ? ' (calculated filters applied in browser)' : ''}`
            : 'No matches. Loosen the conditions.'
        );
        setStatusErr(false);
      } catch (e: unknown) {
        setRows([]);
        setStatusText(
          `Could not run: ${e instanceof Error ? e.message : String(e)}. If blocked by CORS, set a proxy prefix under "Fields & Import".`
        );
        setStatusErr(true);
      } finally {
        setRunning(false);
      }
    },
    [queryText, srvSort, capBucket, groupCode, nseOnly, proxyPrefix]
  );

  // Run default prebuilt screen on first mount
  useEffect(() => {
    runScan(false, PRE[0][1]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persistMine = (next: [string, string][]) => {
    setMineList(next);
    try {
      localStorage.setItem(MINE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleSaveScreen = () => {
    const q = queryText.trim();
    const nm = saveName.trim();
    if (!q || !nm) return;
    const next = [...mineList, [nm, q] as [string, string]];
    persistMine(next);
    setMineIdx(String(next.length - 1));
    setSaveName('');
    setSaveOpen(false);
  };

  const handleDeleteScreen = () => {
    if (mineIdx === '') return;
    const i = Number(mineIdx);
    const next = mineList.filter((_, idx) => idx !== i);
    persistMine(next);
    setMineIdx('');
  };

  // --- Saved Filter Alert Rules Execution ---
  const evaluateRuleSymbols = useCallback(
    async (rule: ScreenerAlertRule): Promise<string[]> => {
      const parsed = parseQuery(rule.query);
      const filters = [...parsed.filters];
      const cap = CAPS[rule.capBucket];
      if (cap) {
        if (cap[0] != null) filters.push({ left: 'market_cap_basic', operation: 'egreater', right: cap[0] });
        if (cap[1] != null) filters.push({ left: 'market_cap_basic', operation: 'less', right: cap[1] });
      }
      if (rule.nseOnly) filters.push({ left: 'exchange', operation: 'equal', right: 'NSE' });
      filters.push({ left: 'type', operation: 'equal', right: 'stock' });
      const sets = parsed.sets.length ? parsed.sets : rule.groupCode ? ['SYML:' + rule.groupCode] : [];
      const colsNeed = [...new Set(['name', 'close', ...parsed.base, ...parsed.used.filter((k) => !k.startsWith('d_'))])];
      const body = JSON.stringify({
        columns: colsNeed,
        filter: filters,
        ignore_unknown_fields: true,
        options: { lang: 'en' },
        range: [0, 600],
        sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' },
        markets: ['india'],
        symbols: sets.length ? { symbolset: sets, query: { types: [] } } : { query: { types: [] }, tickers: [] },
      });
      const j = await postTradingViewScan('https://scanner.tradingview.com/india/scan', body, proxyPrefix);
      const raw = Array.isArray(j?.data) ? j.data : [];
      let list = raw.map((x: any) => {
        const o: Record<string, any> = {};
        colsNeed.forEach((f, idx) => {
          o[f] = x.d?.[idx];
        });
        DER.forEach((d) => {
          o[d.key] = d.formula(o);
        });
        return o;
      });
      if (parsed.local.length) {
        list = list.filter((o: any) => parsed.local.every((c) => o[c.key] != null && cmpVal(o[c.key], c.op, c.n)));
      }
      return list.map((o: any) => String(o.name || '').trim()).filter(Boolean);
    },
    [proxyPrefix]
  );

  const checkAllAlertRules = useCallback(
    async (manual = false) => {
      const activeRules = alertRules.filter((r) => r.active);
      if (!activeRules.length || checkingRules) return;
      setCheckingRules(true);
      try {
        let totalNew = 0;
        const updated = [...alertRules];
        for (let i = 0; i < updated.length; i++) {
          const r = updated[i];
          if (!r.active) continue;
          try {
            const matched = await evaluateRuleSymbols(r);
            const prevSet = new Set(r.lastMatches);
            const entered = matched.filter((s) => !prevSet.has(s));
            updated[i] = {
              ...r,
              lastCheckedAt: Date.now(),
              lastMatches: matched,
              newHits: entered,
            };
            if (entered.length > 0) {
              totalNew += entered.length;
              onToast?.(
                `Breakout Screener Alert [${r.name}]: ${entered.slice(0, 4).join(', ')}${entered.length > 4 ? ` +${entered.length - 4}` : ''} entered setup`
              );
            }
          } catch {
            // skip failing rule quietly on background check
          }
        }
        persistAlertRules(updated);
        if (manual && totalNew === 0) {
          onToast?.(`Checked ${activeRules.length} screener alert rule${activeRules.length > 1 ? 's' : ''}: no new entrants.`);
        }
      } finally {
        setCheckingRules(false);
      }
    },
    [alertRules, checkingRules, evaluateRuleSymbols, onToast, persistAlertRules]
  );

  useEffect(() => {
    if (!alertRules.some((r) => r.active)) return;
    const id = window.setInterval(() => {
      void checkAllAlertRules(false);
    }, 180_000);
    return () => window.clearInterval(id);
  }, [alertRules, checkAllAlertRules]);

  const handleWatchCurrentQuery = () => {
    const q = queryText.trim();
    if (!q) return;
    try {
      parseQuery(q);
    } catch (e: unknown) {
      onToast?.(e instanceof Error ? e.message : 'Fix screener query syntax first.');
      return;
    }
    const label =
      preIdx !== '' && PRE[Number(preIdx)]
        ? PRE[Number(preIdx)][0]
        : mineIdx !== '' && mineList[Number(mineIdx)]
          ? mineList[Number(mineIdx)][0]
          : q.slice(0, 34);
    const seedMatches = rows.map((r) => String(r.name || '').trim()).filter(Boolean);
    const rule: ScreenerAlertRule = {
      id: `scr_${Date.now().toString(36)}`,
      name: label,
      query: q,
      capBucket,
      groupCode,
      nseOnly,
      active: true,
      lastCheckedAt: Date.now(),
      lastMatches: seedMatches,
      newHits: [],
    };
    persistAlertRules([rule, ...alertRules]);
    onToast?.(`Saved screener alert rule "${label}" (${seedMatches.length} baseline matches).`);
  };

  const handlePinStockWatch = async (symStr: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const clean = symStr.replace(/\.NS$/i, '').toUpperCase();
    await addWatchlistItem({ symbol: clean, source: 'nse', label: clean });
    onToast?.(`Pinned ${clean} (NSE) to Watchlist.`);
  };

  const handleAddStockPortfolio = async (symStr: string, r: Record<string, any>, e: React.MouseEvent) => {
    e.stopPropagation();
    const clean = symStr.replace(/\.NS$/i, '').toUpperCase();
    const px = Number(r.close) || 0;
    if (px <= 0) return;
    await addHolding({
      symbol: clean,
      source: 'nse',
      name: String(r.description || clean),
      assetClass: 'Stock',
      qty: 1,
      avgCost: px,
      currency: 'INR',
    });
    onToast?.(`Added 1 ${clean} to Portfolio @ ₹${px.toLocaleString('en-IN')}`);
  };

  const handleArmStockAlert = async (symStr: string, r: Record<string, any>, e: React.MouseEvent) => {
    e.stopPropagation();
    const clean = symStr.replace(/\.NS$/i, '').toUpperCase();
    const px = Number(r.close) || 0;
    if (px <= 0) return;
    const target = Number((px * 1.02).toFixed(2));
    await addSimAlert({
      symbol: clean,
      source: 'nse',
      targetPrice: target,
      direction: 'ABOVE',
      label: 'Screener +2% Alert',
      sound: true,
    });
    onToast?.(`Armed Breakout Alert on ${clean} ≥ ₹${target.toLocaleString('en-IN')}`);
  };

  const handleSimulateStock = (symStr: string, r: Record<string, any>, e: React.MouseEvent) => {
    e.stopPropagation();
    const clean = symStr.replace(/\.NS$/i, '').toUpperCase();
    const px = Number(r.close) || undefined;
    onSimulateSymbol?.({
      sym: clean,
      src: 'nse',
      side: 'LONG',
      entryPrice: px,
      stopLoss: px ? Number((px * 0.96).toFixed(2)) : undefined,
      takeProfit: px ? Number((px * 1.08).toFixed(2)) : undefined,
      mode: 'replace',
    });
  };

  const useMatrix = (m: any[][], sourceName: string) => {
    if (m.length < 2) {
      setStatusText('No rows found in that table.');
      setStatusErr(true);
      return;
    }
    let h = 0;
    while (h < m.length - 1 && m[h].filter((x) => String(x).trim() !== '').length < 2) h++;
    const head = m[h].map((x, i) => String(x || '').trim() || 'Col ' + (i + 1));
    const data = m.slice(h + 1).map((r) => {
      const o: Record<string, any> = {};
      head.forEach((k, i) => {
        let v = r[i];
        if (typeof v === 'string') {
          const t = v.replace(/,/g, '').trim();
          v = t !== '' && Number.isFinite(Number(t)) ? Number(t) : v;
        }
        o[k] = v;
      });
      return o;
    });
    const isNumeric = (k: string) =>
      data.slice(0, 30).filter((r) => typeof r[k] === 'number').length > data.slice(0, 30).length / 2;
    const c: ColDef[] = head.map((k) => ({
      key: k,
      title: k,
      type: isNumeric(k) ? 'raw' : 'str',
      align: isNumeric(k) ? undefined : 'l',
    }));
    setRows(data);
    setCols(c);
    setLastScan(false);
    setSortKey(null);
    setSortDir(-1);
    setStatusText(`${data.length} imported rows`);
    setStatusErr(false);
    setMetaText(`${data.length} rows · ${sourceName} · ${istStamp(Date.now())}`);
    setOpenPop('none');
  };

  const handleFileUpload = async (file: File) => {
    try {
      if (/\.csv$/i.test(file.name)) {
        useMatrix(parseDelimited(await file.text()), file.name);
        return;
      }
      await ensureXlsx();
      const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames.find((n: string) => /data|screen|result/i.test(n)) || wb.SheetNames[0]];
      useMatrix(window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }), file.name);
    } catch (e: unknown) {
      setMetaText('');
      setStatusText(e instanceof Error ? e.message : String(e));
      setStatusErr(true);
    }
  };

  const handleSort = (col: ColDef) => {
    const k = col.key;
    const isStr = col.type === 'str';
    const nextDir = sortKey === k ? -sortDir : isStr ? 1 : -1;
    if (lastScan && rows.length >= 1000 && !k.startsWith('d_') && k !== 'sector') {
      const nextSrv = { key: k, dir: nextDir };
      setSrvSort(nextSrv);
      runScan(true, queryText, nextSrv);
      return;
    }
    setSortKey(k);
    setSortDir(nextDir);
    if (lastScan) setSrvSort({ key: k, dir: nextDir });
  };

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows;
    return [...rows].sort((a, b) => {
      const x = a[sortKey];
      const y = b[sortKey];
      if (x == null || x === '') return 1;
      if (y == null || y === '') return -1;
      const nx = Number(x);
      const ny = Number(y);
      return (Number.isFinite(nx) && Number.isFinite(ny) ? nx - ny : String(x).localeCompare(String(y))) * sortDir;
    });
  }, [rows, sortKey, sortDir]);

  const compactCols = useMemo(() => {
    if (!lastScan || expandedMobile) return cols;
    return cols.filter((c) => c.key === 'name' || c.key === 'close' || c.key === 'change' || focusSet.has(c.key));
  }, [cols, lastScan, expandedMobile, focusSet]);

  const exportCsv = () => {
    const lines = [cols.map((c) => c.title).join(',')].concat(
      sortedRows.map((r) =>
        cols
          .map((c) => {
            let v = r[c.key];
            if (c.type === 'cr' && v != null) v = Number(v) / 1e7;
            return '"' + String(v ?? '').replace(/"/g, '""') + '"';
          })
          .join(',')
      )
    );
    downloadLocal('screen.csv', lines.join('\r\n'), 'text/csv');
  };

  const screenerSheetTables = useMemo<PageSheetTable[]>(() => {
    if (!sortedRows.length) return [];
    return [
      {
        tabName: 'Stocks - Screener',
        description: `TradingView India Screener (${sortedRows.length} matches)`,
        headers: cols.map((c) => c.title),
        rows: sortedRows.slice(0, 2000).map((r) =>
          cols.map((c) => {
            let v = r[c.key];
            if (c.type === 'cr' && v != null && Number.isFinite(Number(v))) {
              v = Number((Number(v) / 1e7).toFixed(2));
            } else if (typeof v === 'number' && !Number.isFinite(v)) {
              v = '';
            }
            return v ?? '';
          })
        ),
      },
    ];
  }, [sortedRows, cols]);
  usePublishPageSheet('screener', screenerSheetTables);

  return (
    <div className="space-y-3" ref={popWrapRef}>
      <section className="td-card p-3.5 space-y-2.5 relative">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={preIdx}
            onChange={(e) => {
              const v = e.target.value;
              setPreIdx(v);
              if (v !== '') {
                const q = PRE[Number(v)][1];
                setQueryText(q);
                setMineIdx('');
                setOpenPop('none');
                runScan(false, q);
              }
            }}
            aria-label="Prebuilt screen"
            className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 max-w-[200px]"
          >
            <option value="">Screen…</option>
            {PRE.map(([name], i) => (
              <option key={name} value={String(i)}>
                {name}
              </option>
            ))}
          </select>

          <select
            value={mineIdx}
            onChange={(e) => {
              const v = e.target.value;
              setMineIdx(v);
              if (v !== '' && mineList[Number(v)]) {
                const q = mineList[Number(v)][1];
                setQueryText(q);
                setPreIdx('');
                setOpenPop('none');
                runScan(false, q);
              }
            }}
            aria-label="Saved screens"
            className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 max-w-[160px]"
          >
            <option value="">Mine…</option>
            {mineList.map(([name], i) => (
              <option key={`${name}-${i}`} value={String(i)}>
                {name}
              </option>
            ))}
          </select>

          <div className="relative flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSaveOpen((x) => !x)}
              disabled={!queryText.trim()}
              title="Save current query"
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Save
            </button>
            <button
              type="button"
              onClick={handleDeleteScreen}
              disabled={mineIdx === ''}
              title="Delete selected saved screen"
              className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>

            {saveOpen && (
              <div className="absolute left-0 top-full mt-1.5 z-30 w-60 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg flex items-center gap-1.5">
                <input
                  type="text"
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSaveScreen()}
                  placeholder="Screen name…"
                  autoFocus
                  className="flex-1 text-xs px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                />
                <button
                  type="button"
                  onClick={handleSaveScreen}
                  className="px-2.5 py-1 rounded bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Save
                </button>
              </div>
            )}
          </div>

          <select
            value={capBucket}
            onChange={(e) => {
              const v = e.target.value;
              setCapBucket(v);
              if (queryText.trim()) runScan(false, queryText, srvSort, v, groupCode, nseOnly);
            }}
            aria-label="Market cap bucket"
            className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Cap: All</option>
            <option value="large">Large &gt; ₹20,000 Cr</option>
            <option value="mid">Mid ₹5,000–20,000 Cr</option>
            <option value="small">Small ₹500–5,000 Cr</option>
            <option value="micro">Micro &lt; ₹500 Cr</option>
          </select>

          <select
            value={groupCode}
            onChange={(e) => {
              const v = e.target.value;
              setGroupCode(v);
              if (queryText.trim()) runScan(false, queryText, srvSort, capBucket, v, nseOnly);
            }}
            aria-label="Index group"
            className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 max-w-[165px]"
          >
            {GROUPS.map(([label, val]) => (
              <option key={label} value={val}>
                {label}
              </option>
            ))}
          </select>

          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={nseOnly}
              onChange={(e) => {
                const v = e.target.checked;
                setNseOnly(v);
                if (queryText.trim()) runScan(false, queryText, srvSort, capBucket, groupCode, v);
              }}
              className="accent-blue-600"
            />
            NSE only
          </label>

          <button
            type="button"
            onClick={() => {
              setOpenPop('none');
              runScan(true);
            }}
            disabled={running}
            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <Play className="w-3 h-3" />
            {running ? 'Running…' : 'Run'}
          </button>

          <button
            type="button"
            onClick={() => setOpenPop((p) => (p === 'query' ? 'none' : 'query'))}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer ${
              openPop === 'query'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            Query <ChevronDown className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={() => setOpenPop((p) => (p === 'more' ? 'none' : 'more'))}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1 cursor-pointer ${
              openPop === 'more'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            Fields &amp; Import <ChevronDown className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={handleWatchCurrentQuery}
            disabled={!queryText.trim()}
            title="Watch this screen query and alert when new tickers enter"
            className="px-2.5 py-1.5 rounded-lg border border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-medium hover:bg-amber-500/10 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
          >
            <BellRing className="w-3.5 h-3.5" />
            Watch Alert
          </button>

          <button
            type="button"
            onClick={exportCsv}
            disabled={!sortedRows.length}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>

          {lastScan && sortedRows.length > 0 && (
            <button
              type="button"
              onClick={() => setExpandedMobile((x) => !x)}
              className="md:hidden px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
            >
              {expandedMobile ? 'Compact' : 'All cols'}
            </button>
          )}

          <div className="ml-auto flex items-center gap-2 text-xs">
            <span className={statusErr ? 'text-rose-500 font-medium' : 'text-slate-500 dark:text-slate-400'}>
              {statusText}
            </span>
            {metaText && <span className="font-mono text-[11px] text-slate-400">{metaText}</span>}
          </div>
        </div>

        {/* Saved Screener Alert Rules */}
        {alertRules.length > 0 && (
          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                <BellRing className="w-3.5 h-3.5 text-amber-500" />
                <span>Saved Filter Alert Rules ({alertRules.length})</span>
              </div>
              <button
                type="button"
                onClick={() => void checkAllAlertRules(true)}
                disabled={checkingRules}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${checkingRules ? 'animate-spin' : ''}`} />
                <span>{checkingRules ? 'Checking…' : 'Check Rules Now'}</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {alertRules.map((rule) => (
                <div
                  key={rule.id}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                    rule.newHits.length > 0
                      ? 'border-emerald-500/40 bg-emerald-500/5'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setQueryText(rule.query);
                      setCapBucket(rule.capBucket);
                      setGroupCode(rule.groupCode);
                      setNseOnly(rule.nseOnly);
                      runScan(true, rule.query, srvSort, rule.capBucket, rule.groupCode, rule.nseOnly);
                    }}
                    className="font-semibold text-slate-800 dark:text-slate-100 hover:text-blue-600 cursor-pointer text-left"
                    title={rule.query}
                  >
                    {rule.name}
                  </button>
                  <span className="font-mono text-[10px] text-slate-400">
                    {rule.lastMatches.length} hits
                  </span>
                  {rule.newHits.length > 0 && (
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                      +{rule.newHits.length} new:
                      {rule.newHits.slice(0, 3).map((sym) => (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => onSelectSymbol?.(sym.replace(/\.NS$/i, ''), 'nse')}
                          className="underline hover:text-emerald-500 cursor-pointer"
                        >
                          {sym}
                        </button>
                      ))}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      persistAlertRules(
                        alertRules.map((x) => (x.id === rule.id ? { ...x, active: !x.active } : x))
                      )
                    }
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border cursor-pointer ${
                      rule.active
                        ? 'border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                        : 'border-slate-300 dark:border-slate-700 text-slate-400'
                    }`}
                  >
                    {rule.active ? 'ON' : 'PAUSED'}
                  </button>
                  <button
                    type="button"
                    onClick={() => persistAlertRules(alertRules.filter((x) => x.id !== rule.id))}
                    className="text-slate-400 hover:text-rose-500 cursor-pointer"
                    title="Delete rule"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Query Editor Drawer */}
        {openPop === 'query' && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <textarea
              rows={3}
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  setOpenPop('none');
                  runScan(true);
                }
              }}
              spellCheck={false}
              placeholder="Market capitalization > 1000 AND Price to earning < 25 AND Return on equity > 15   (Ctrl+Enter runs)"
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs"
            />
            <div className="text-[11px] text-slate-500">
              Press <span className="font-mono">Ctrl+Enter</span> to execute query. Click any stock row to open its chart.
            </div>
          </div>
        )}

        {/* Fields & Import Drawer */}
        {openPop === 'more' && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3 text-xs">
            <div className="space-y-1.5 leading-relaxed">
              {fieldGroups.map(([grpName, items]) => (
                <div key={grpName}>
                  <b className="text-slate-800 dark:text-slate-200 mr-1.5">{grpName}:</b>
                  {items.map((name, i) => (
                    <React.Fragment key={name}>
                      <button
                        type="button"
                        onClick={() => {
                          setQueryText((prev) => (prev.trim() ? `${prev.trim()} AND ${name} ` : `${name} `));
                          setOpenPop('query');
                        }}
                        className="text-blue-600 dark:text-blue-400 hover:underline font-medium cursor-pointer"
                      >
                        {name}
                      </button>
                      {i < items.length - 1 && <span className="text-slate-400 mx-1">·</span>}
                    </React.Fragment>
                  ))}
                </div>
              ))}
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Click a field to append it to your query. Supports operators{' '}
              <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 rounded">&gt; &lt; &gt;= &lt;= = !=</code>,
              field-to-field rules like{' '}
              <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 rounded">Price &gt; SMA 200</code>,
              text filters like{' '}
              <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 rounded">Sector = Finance</code>,
              and universe filters like{' '}
              <code className="font-mono bg-slate-100 dark:bg-slate-800 px-1 rounded">Index = Nifty 500</code>.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-slate-500">Proxy prefix (optional):</label>
              <input
                type="text"
                value={proxyPrefix}
                onChange={(e) => setProxyPrefix(e.target.value)}
                placeholder="https://your-proxy.example/?url="
                spellCheck={false}
                className="flex-1 min-w-[220px] px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-xs"
              />
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                Import a Screener.in result (parsed locally in browser)
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-1.5 font-medium">
                  <Upload className="w-3.5 h-3.5" />
                  Choose .xlsx / .csv
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileUpload(f);
                    }}
                  />
                </label>
              </div>
              <textarea
                rows={3}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="…or paste a tab-separated table copied from Screener.in"
                className="w-full p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => pasteText.trim() && useMatrix(parseDelimited(pasteText), 'Pasted table')}
                disabled={!pasteText.trim()}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold disabled:opacity-40 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Use pasted table
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Screener Table */}
      <section className="td-card overflow-hidden">
        <div className="overflow-x-auto max-h-[68vh]">
          <table className="w-full text-xs text-right tabular-nums">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-2 px-2.5 text-left font-medium">#</th>
                {cols.map((col) => (
                  <th
                    key={col.key}
                    onClick={() => handleSort(col)}
                    className={`py-2 px-2.5 font-medium whitespace-nowrap cursor-pointer select-none hover:text-slate-900 dark:hover:text-slate-100 hidden md:table-cell ${
                      col.align === 'l' ? 'text-left' : 'text-right'
                    }`}
                  >
                    {col.title}
                    {sortKey === col.key ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}
                  </th>
                ))}
                {/* Mobile columns */}
                {compactCols.map((col) => (
                  <th
                    key={`m-${col.key}`}
                    onClick={() => handleSort(col)}
                    className={`py-2 px-2 font-medium whitespace-nowrap cursor-pointer select-none md:hidden ${
                      col.align === 'l' ? 'text-left' : 'text-right'
                    }`}
                  >
                    {col.title}
                    {sortKey === col.key ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}
                  </th>
                ))}
                <th className="py-2 px-2.5 text-right font-medium whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {sortedRows.map((r, i) => {
                const symStr = String(r.name ?? r.Symbol ?? r[cols[0]?.key] ?? '');
                const cleanSym = symStr.replace(/\.NS$/i, '').toUpperCase();
                const renderCell = (col: ColDef) => {
                  const v = r[col.key];
                  if (col.type === 'str') return v == null || v === '' ? '—' : String(v);
                  if (col.type === 'pct') {
                    const num = Number(v);
                    if (v == null || v === '' || !Number.isFinite(num)) return '—';
                    return (
                      <span className={num > 0 ? 'text-emerald-600 dark:text-emerald-400' : num < 0 ? 'text-rose-600 dark:text-rose-400' : ''}>
                        {num > 0 ? '+' : ''}
                        {nf(num, 2)}%
                      </span>
                    );
                  }
                  if (col.type === 'cr') return v == null ? '—' : nf(Number(v) / 1e7, 0);
                  if (col.type === 'n1') return nf(v, 1);
                  if (col.type === 'n2') return nf(v, 2);
                  if (col.type === 'big') return fmtBigIn(v);
                  if (col.type === 'raw') return v == null ? '' : String(v);
                  return nf(v, 2);
                };

                return (
                  <tr
                    key={`${symStr}-${i}`}
                    onClick={() => {
                      if (symStr && onSelectSymbol) {
                        onSelectSymbol(symStr.replace(/\.NS$/i, ''), 'nse');
                      }
                    }}
                    className={onSelectSymbol && symStr ? 'hover:bg-slate-50 dark:hover:bg-slate-900/60 cursor-pointer' : ''}
                  >
                    <td className="py-1.5 px-2.5 text-left text-slate-400 font-mono">{i + 1}</td>
                    {cols.map((col) => (
                      <td
                        key={col.key}
                        className={`py-1.5 px-2.5 whitespace-nowrap hidden md:table-cell font-mono ${
                          col.align === 'l' ? 'text-left font-sans' : 'text-right'
                        } ${col.key === 'description' ? 'max-w-[220px] truncate' : ''} ${
                          col.key === 'name' ? 'font-semibold text-slate-900 dark:text-slate-100' : ''
                        }`}
                      >
                        {renderCell(col)}
                      </td>
                    ))}
                    {compactCols.map((col) => (
                      <td
                        key={`m-${col.key}`}
                        className={`py-1.5 px-2 whitespace-nowrap md:hidden font-mono ${
                          col.align === 'l' ? 'text-left font-sans' : 'text-right'
                        } ${col.key === 'description' ? 'max-w-[110px] truncate' : ''} ${
                          col.key === 'name' ? 'font-semibold text-slate-900 dark:text-slate-100' : ''
                        }`}
                      >
                        {renderCell(col)}
                      </td>
                    ))}
                    <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                      {cleanSym && (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => void handlePinStockWatch(symStr, e)}
                            title="Pin to Watchlist"
                            className={`p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer ${
                              watchlistSet.has(cleanSym) ? 'text-amber-500' : 'text-slate-400'
                            }`}
                          >
                            <Star className={`w-3.5 h-3.5 ${watchlistSet.has(cleanSym) ? 'fill-current' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => void handleAddStockPortfolio(symStr, r, e)}
                            title="Add 1 share to Portfolio"
                            className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          >
                            <Briefcase className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => void handleArmStockAlert(symStr, r, e)}
                            title="Arm +2% Price Alert"
                            className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-400 hover:text-amber-500 cursor-pointer"
                          >
                            <Bell className="w-3.5 h-3.5" />
                          </button>
                          {onSimulateSymbol && (
                            <button
                              type="button"
                              onClick={(e) => handleSimulateStock(symStr, r, e)}
                              title="Open in Paper Trade Simulator"
                              className="px-1.5 py-0.5 rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 text-[10px] font-semibold cursor-pointer inline-flex items-center gap-0.5"
                            >
                              <Play className="w-2.5 h-2.5" />
                              <span>Sim</span>
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!sortedRows.length && (
                <tr>
                  <td colSpan={cols.length + 2} className="py-8 text-center text-slate-400">
                    {running ? 'Scanning TradingView India equities…' : 'No rows to display.'}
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
