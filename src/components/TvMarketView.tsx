import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Bell,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Globe,
  Play,
  RefreshCw,
  Star,
  Table2,
  TrendingUp,
} from 'lucide-react';
import { MacroSignal, MultiChartSlot, PageSheetTable, SymbolSource } from '../types';
import { postTradingViewScan } from '../services/marketApi';
import { subscribeMiniTickers } from '../services/binanceWs';
import { useAppData } from '../contexts/AppDataContext';
import { usePublishPageSheet } from '../hooks/usePublishPageSheet';
import { downloadLocal, istStamp } from '../utils/format';
import { AnimatedPrice } from './AnimatedPrice';
import { MarketSentimentCard } from './MarketSentimentCard';
import { TvSelectedHeatmap } from './TvSelectedHeatmap';

interface TvCol {
  key: string;
  label: string;
  type: 'str' | 'num' | 'num1' | 'num3' | 'num4' | 'pct' | 'big' | 'weight' | 'range52' | 'dayRange';
  align?: 'l';
}

type StockTablePreset = 'overview' | 'performance' | 'valuation';
type GlobalTablePreset = 'intraday' | 'performance';
type DisplayMode = 'table' | 'sectors' | 'matrix' | 'grid' | 'pulse';

const GLOBAL_SCAN_FIELDS = [
  'name',
  'description',
  'open',
  'high',
  'low',
  'close',
  'change',
  'change_abs',
  'gap',
  'volume',
  'Perf.W',
  'Perf.1M',
  'Perf.3M',
  'Perf.YTD',
  'Perf.Y',
  'price_52_week_high',
  'price_52_week_low',
  'RSI',
  'currency',
];

const GLOBAL_COLS_BY_PRESET: Record<GlobalTablePreset, TvCol[]> = {
  intraday: [
    { key: 'name', label: 'Symbol', type: 'str', align: 'l' },
    { key: 'description', label: 'Benchmark', type: 'str', align: 'l' },
    { key: 'region', label: 'Region', type: 'str', align: 'l' },
    { key: '_kindLabel', label: 'Type', type: 'str', align: 'l' },
    { key: 'close', label: 'Level', type: 'num' },
    { key: 'change', label: '1D %', type: 'pct' },
    { key: '_gap', label: 'Gap %', type: 'pct' },
    { key: 'change_abs', label: '1D Pts', type: 'num' },
    { key: '_dayRange', label: 'Day Range', type: 'dayRange' },
    { key: 'RSI', label: 'RSI 14', type: 'num1' },
    { key: 'Perf.YTD', label: 'YTD %', type: 'pct' },
  ],
  performance: [
    { key: 'name', label: 'Symbol', type: 'str', align: 'l' },
    { key: 'description', label: 'Benchmark', type: 'str', align: 'l' },
    { key: 'region', label: 'Region', type: 'str', align: 'l' },
    { key: 'close', label: 'Level', type: 'num' },
    { key: 'change', label: '1D %', type: 'pct' },
    { key: 'Perf.W', label: '1W %', type: 'pct' },
    { key: 'Perf.1M', label: '1M %', type: 'pct' },
    { key: 'Perf.3M', label: '3M %', type: 'pct' },
    { key: 'Perf.YTD', label: 'YTD %', type: 'pct' },
    { key: 'Perf.Y', label: '1Y %', type: 'pct' },
    { key: '_range52', label: '52W Pos', type: 'range52' },
  ],
};

const STOCK_SCAN_FIELDS = [
  'name',
  'description',
  'open',
  'close',
  'change',
  'change_abs',
  'gap',
  'volume',
  'market_cap_basic',
  'price_earnings_ttm',
  'sector',
  'Perf.W',
  'Perf.1M',
  'Perf.3M',
  'Perf.YTD',
  'Perf.Y',
  'price_52_week_high',
  'price_52_week_low',
  'RSI',
  'dividend_yield_recent',
  'currency',
];

const STOCK_COLS_BY_PRESET: Record<StockTablePreset, TvCol[]> = {
  overview: [
    { key: 'name', label: 'Symbol', type: 'str', align: 'l' },
    { key: 'description', label: 'Company', type: 'str', align: 'l' },
    { key: '_weight', label: 'Weight %', type: 'weight' },
    { key: 'close', label: 'Price', type: 'num' },
    { key: 'change', label: '1D %', type: 'pct' },
    { key: '_gap', label: 'Gap %', type: 'pct' },
    { key: 'market_cap_basic', label: 'Mkt Cap', type: 'big' },
    { key: 'volume', label: 'Volume', type: 'big' },
    { key: 'price_earnings_ttm', label: 'P/E', type: 'num1' },
    { key: 'sector', label: 'Sector', type: 'str', align: 'l' },
  ],
  performance: [
    { key: 'name', label: 'Symbol', type: 'str', align: 'l' },
    { key: 'description', label: 'Company', type: 'str', align: 'l' },
    { key: '_weight', label: 'Weight %', type: 'weight' },
    { key: 'close', label: 'Price', type: 'num' },
    { key: 'change', label: '1D %', type: 'pct' },
    { key: '_gap', label: 'Gap %', type: 'pct' },
    { key: 'Perf.W', label: '1W %', type: 'pct' },
    { key: 'Perf.1M', label: '1M %', type: 'pct' },
    { key: 'Perf.3M', label: '3M %', type: 'pct' },
    { key: 'Perf.YTD', label: 'YTD %', type: 'pct' },
    { key: 'Perf.Y', label: '1Y %', type: 'pct' },
  ],
  valuation: [
    { key: 'name', label: 'Symbol', type: 'str', align: 'l' },
    { key: 'description', label: 'Company', type: 'str', align: 'l' },
    { key: 'close', label: 'Price', type: 'num' },
    { key: 'market_cap_basic', label: 'Mkt Cap', type: 'big' },
    { key: 'price_earnings_ttm', label: 'P/E', type: 'num1' },
    { key: 'dividend_yield_recent', label: 'Div %', type: 'num1' },
    { key: 'RSI', label: 'RSI 14', type: 'num1' },
    { key: '_range52', label: '52W Position', type: 'range52' },
    { key: 'sector', label: 'Sector', type: 'str', align: 'l' },
  ],
};

const STOCKS: Record<string, { market: string; manual?: boolean; idx: [string, string][] }> = {
  'United States': {
    market: 'america',
    idx: [
      ['Nasdaq-100', 'NASDAQ;NDX'],
      ['S&P 500', 'SP;SPX'],
      ['Dow Jones 30', 'DJ;DJI'],
      ['Russell 2000', 'TVC;RUT'],
    ],
  },
  India: {
    market: 'india',
    idx: [
      ['Nifty 50', 'NSE;NIFTY'],
      ['Nifty Next 50 (LargeCap)', 'NSE;NIFTYJR'],
      ['Nifty 100 (LargeCap)', 'NSE;CNX100'],
      ['Nifty 200', 'NSE;CNX200'],
      ['Nifty LargeMidcap 250', 'NSE;NIFTY_LARGEMID250'],
      ['Nifty 500', 'NSE;CNX500'],
      ['Nifty Total Market (750)', 'NSE;NIFTY_TOTAL_MKT'],
      ['Nifty Midcap 50', 'NSE;NIFTYMIDCAP50'],
      ['Nifty Midcap 100', 'NSE;CNXMIDCAP'],
      ['Nifty Midcap 150', 'NSE;NIFTYMIDCAP150'],
      ['Nifty MidSmallcap 400', 'NSE;NIFTYMIDSML400'],
      ['Nifty Smallcap 100', 'NSE;CNXSMALLCAP'],
      ['Nifty Smallcap 250', 'NSE;NIFTYSMLCAP250'],
      ['Nifty Microcap 250', 'NSE;NIFTY_MICROCAP250'],
      ['Nifty Bank', 'NSE;BANKNIFTY'],
      ['Nifty Financial Services', 'NSE;CNXFINANCE'],
      ['Nifty IT', 'NSE;CNXIT'],
      ['Nifty Pharma', 'NSE;CNXPHARMA'],
      ['Nifty Auto', 'NSE;CNXAUTO'],
      ['Nifty Metal', 'NSE;CNXMETAL'],
      ['Nifty FMCG', 'NSE;CNXFMCG'],
      ['Nifty Energy', 'NSE;CNXENERGY'],
      ['Nifty PSU Bank', 'NSE;CNXPSUBANK'],
      ['Nifty Infra', 'NSE;CNXINFRA'],
      ['Nifty Realty', 'NSE;CNXREALTY'],
      ['BSE Sensex', 'BSE;SENSEX'],
      ['BSE 500', 'BSE;BSE500'],
    ],
  },
  'United Kingdom': {
    market: 'uk',
    idx: [
      ['FTSE 100', 'FTSE;UKX'],
      ['FTSE 250', 'FTSE;MCX'],
    ],
  },
  Germany: {
    market: 'germany',
    idx: [
      ['DAX', 'XETR;DAX'],
      ['MDAX', 'XETR;MDAX'],
    ],
  },
  Eurozone: {
    market: 'global',
    idx: [['Euro Stoxx 50', 'TVC;SX5E']],
  },
  France: { market: 'france', idx: [['CAC 40', 'EURONEXT;PX1']] },
  Switzerland: { market: 'switzerland', idx: [['SMI Zurich', 'SIX;SMI']] },
  Spain: { market: 'spain', idx: [['IBEX 35', 'BME;IBC']] },
  Japan: { market: 'japan', idx: [['Nikkei 225', 'TVC;NI225']] },
  'Hong Kong': { market: 'hongkong', idx: [['Hang Seng', 'TVC;HSI']] },
  China: {
    market: 'china',
    idx: [
      ['CSI 300', 'SSE;000300'],
      ['Shanghai Composite', 'SSE;000001'],
    ],
  },
  Taiwan: { market: 'taiwan', idx: [['FTSE TWSE Taiwan 50 (TAIEX)', 'FTSE;TW50']] },
  Australia: { market: 'australia', idx: [['S&P/ASX 200', 'ASX;XJO']] },
  Canada: { market: 'canada', idx: [['S&P/TSX 60', 'TSX;TX60']] },
  Brazil: { market: 'brazil', idx: [['Ibovespa', 'BMFBOVESPA;IBOV']] },
  'South Korea': { market: 'korea', idx: [['KOSPI 200', 'KRX;KOSPI200']] },
};

const GLOBAL_TICKER_TO_STOCK_INDEX: Record<string, { country: string; code: string }> = {
  'SP:SPX': { country: 'United States', code: 'SP;SPX' },
  'CME_MINI:ES1!': { country: 'United States', code: 'SP;SPX' },
  'NASDAQ:NDX': { country: 'United States', code: 'NASDAQ;NDX' },
  'CME_MINI:NQ1!': { country: 'United States', code: 'NASDAQ;NDX' },
  'DJ:DJI': { country: 'United States', code: 'DJ;DJI' },
  'CBOT_MINI:YM1!': { country: 'United States', code: 'DJ;DJI' },
  'TVC:RUT': { country: 'United States', code: 'TVC;RUT' },
  'CME_MINI:RTY1!': { country: 'United States', code: 'TVC;RUT' },
  'TSX:TX60': { country: 'Canada', code: 'TSX;TX60' },
  'BMFBOVESPA:IBOV': { country: 'Brazil', code: 'BMFBOVESPA;IBOV' },
  'FTSE:UKX': { country: 'United Kingdom', code: 'FTSE;UKX' },
  'ICEEUR:Z1!': { country: 'United Kingdom', code: 'FTSE;UKX' },
  'XETR:DAX': { country: 'Germany', code: 'XETR;DAX' },
  'EUREX:FDAX1!': { country: 'Germany', code: 'XETR;DAX' },
  'EURONEXT:PX1': { country: 'France', code: 'EURONEXT;PX1' },
  'TVC:SX5E': { country: 'Eurozone', code: 'TVC;SX5E' },
  'EUREX:FESX1!': { country: 'Eurozone', code: 'TVC;SX5E' },
  'SIX:SMI': { country: 'Switzerland', code: 'SIX;SMI' },
  'TVC:IBEX35': { country: 'Spain', code: 'BME;IBC' },
  'TVC:NI225': { country: 'Japan', code: 'TVC;NI225' },
  'OSE:NK2251!': { country: 'Japan', code: 'TVC;NI225' },
  'TVC:HSI': { country: 'Hong Kong', code: 'TVC;HSI' },
  'HKEX:HSI1!': { country: 'Hong Kong', code: 'TVC;HSI' },
  'SSE:000300': { country: 'China', code: 'SSE;000300' },
  'SGX:CN1!': { country: 'China', code: 'SSE;000300' },
  'SSE:000001': { country: 'China', code: 'SSE;000001' },
  'TVC:KOSPI': { country: 'South Korea', code: 'KRX;KOSPI200' },
  'ASX:XJO': { country: 'Australia', code: 'ASX;XJO' },
  'TWSE:TAIEX': { country: 'Taiwan', code: 'FTSE;TW50' },
  'NSE:NIFTY': { country: 'India', code: 'NSE;NIFTY' },
  'NSEIX:NIFTY1!': { country: 'India', code: 'NSE;NIFTY' },
  'NSE:NIFTY1!': { country: 'India', code: 'NSE;NIFTY' },
  'NSE:NIFTYJR': { country: 'India', code: 'NSE;NIFTYJR' },
  'NSE:CNX500': { country: 'India', code: 'NSE;CNX500' },
  'NSE:CNXMIDCAP': { country: 'India', code: 'NSE;CNXMIDCAP' },
  'NSE:MIDCPNIFTY1!': { country: 'India', code: 'NSE;CNXMIDCAP' },
  'NSE:CNXSMALLCAP': { country: 'India', code: 'NSE;CNXSMALLCAP' },
  'NSE:BANKNIFTY': { country: 'India', code: 'NSE;BANKNIFTY' },
  'NSE:BANKNIFTY1!': { country: 'India', code: 'NSE;BANKNIFTY' },
  'NSE:CNXFINANCE': { country: 'India', code: 'NSE;CNXFINANCE' },
  'NSE:FINNIFTY1!': { country: 'India', code: 'NSE;CNXFINANCE' },
  'NSE:CNXIT': { country: 'India', code: 'NSE;CNXIT' },
  'NSE:CNXENERGY': { country: 'India', code: 'NSE;CNXENERGY' },
  'BSE:SENSEX': { country: 'India', code: 'BSE;SENSEX' },
};

function resolveIndexConstituentSpec(
  ticker?: string | null
): { country: string; code: string; idxPos: number; name: string; market: string } | null {
  if (!ticker) return null;
  const spec = GLOBAL_TICKER_TO_STOCK_INDEX[ticker.trim().toUpperCase()];
  if (!spec) return null;
  const countryDef = STOCKS[spec.country];
  if (!countryDef) return null;
  const idxPos = countryDef.idx.findIndex((x) => x[1] === spec.code);
  if (idxPos < 0) return null;
  return {
    country: spec.country,
    code: spec.code,
    idxPos,
    name: countryDef.idx[idxPos][0],
    market: countryDef.market,
  };
}

interface GlobalBenchmarkPairSpec {
  id: string;
  label: string;
  region: 'Americas' | 'Europe' | 'Asia-Pacific' | 'India' | 'Volatility & dollar';
  spot?: string;
  futures?: string[];
  yahooSpot?: string;
  yahooFut?: string;
}

const GLOBAL_BENCHMARK_PAIRS: GlobalBenchmarkPairSpec[] = [
  // Americas
  { id: 'spx', label: 'S&P 500', region: 'Americas', spot: 'SP:SPX', futures: ['CME_MINI:ES1!'], yahooSpot: '^GSPC', yahooFut: 'ES=F' },
  { id: 'ndx', label: 'Nasdaq-100', region: 'Americas', spot: 'NASDAQ:NDX', futures: ['CME_MINI:NQ1!'], yahooSpot: '^NDX', yahooFut: 'NQ=F' },
  { id: 'dji', label: 'Dow Jones 30', region: 'Americas', spot: 'DJ:DJI', futures: ['CBOT_MINI:YM1!'], yahooSpot: '^DJI', yahooFut: 'YM=F' },
  { id: 'rut', label: 'Russell 2000', region: 'Americas', spot: 'TVC:RUT', futures: ['CME_MINI:RTY1!'], yahooSpot: '^RUT', yahooFut: 'RTY=F' },
  { id: 'tsx', label: 'S&P/TSX 60', region: 'Americas', spot: 'TSX:TX60', yahooSpot: '^GSPTSE' },
  { id: 'ibov', label: 'Ibovespa', region: 'Americas', spot: 'BMFBOVESPA:IBOV', yahooSpot: '^BVSP' },
  // Europe
  { id: 'dax', label: 'DAX 40', region: 'Europe', spot: 'XETR:DAX', futures: ['EUREX:FDAX1!'], yahooSpot: '^GDAXI', yahooFut: '^GDAXI' },
  { id: 'sx5e', label: 'Euro Stoxx 50', region: 'Europe', spot: 'TVC:SX5E', futures: ['EUREX:FESX1!'], yahooSpot: '^STOXX50E', yahooFut: '^STOXX50E' },
  { id: 'ukx', label: 'FTSE 100', region: 'Europe', spot: 'FTSE:UKX', futures: ['ICEEUR:Z1!'], yahooSpot: '^FTSE', yahooFut: '^FTSE' },
  { id: 'px1', label: 'CAC 40', region: 'Europe', spot: 'EURONEXT:PX1', yahooSpot: '^FCHI' },
  { id: 'smi', label: 'SMI Zurich', region: 'Europe', spot: 'SIX:SMI', yahooSpot: '^SSMI' },
  { id: 'ibex', label: 'IBEX 35', region: 'Europe', spot: 'TVC:IBEX35', yahooSpot: '^IBEX' },
  // Asia-Pacific
  { id: 'n225', label: 'Nikkei 225', region: 'Asia-Pacific', spot: 'TVC:NI225', futures: ['OSE:NK2251!'], yahooSpot: '^N225', yahooFut: '^N225' },
  { id: 'hsi', label: 'Hang Seng', region: 'Asia-Pacific', spot: 'TVC:HSI', futures: ['HKEX:HSI1!'], yahooSpot: '^HSI', yahooFut: '^HSI' },
  { id: 'csi', label: 'China CSI 300 / A50', region: 'Asia-Pacific', spot: 'SSE:000300', futures: ['SGX:CN1!'], yahooSpot: '000300.SS', yahooFut: '000300.SS' },
  { id: 'ssec', label: 'Shanghai Composite', region: 'Asia-Pacific', spot: 'SSE:000001', yahooSpot: '000001.SS' },
  { id: 'kospi', label: 'KOSPI', region: 'Asia-Pacific', spot: 'TVC:KOSPI', yahooSpot: '^KS11' },
  { id: 'asx', label: 'S&P/ASX 200', region: 'Asia-Pacific', spot: 'ASX:XJO', yahooSpot: '^AXJO' },
  { id: 'taiex', label: 'TAIEX', region: 'Asia-Pacific', spot: 'TWSE:TAIEX', yahooSpot: '^TWII' },
  // India
  { id: 'nifty', label: 'Nifty 50 / GIFT Nifty', region: 'India', spot: 'NSE:NIFTY', futures: ['NSEIX:NIFTY1!', 'NSE:NIFTY1!'], yahooSpot: '^NSEI', yahooFut: '^NSEI' },
  { id: 'niftyjr', label: 'Nifty Next 50 (LargeCap)', region: 'India', spot: 'NSE:NIFTYJR', yahooSpot: '^NSEI' },
  { id: 'banknifty', label: 'Bank Nifty', region: 'India', spot: 'NSE:BANKNIFTY', futures: ['NSE:BANKNIFTY1!'], yahooSpot: '^NSEBANK', yahooFut: '^NSEBANK' },
  { id: 'finnifty', label: 'Nifty Fin Services', region: 'India', spot: 'NSE:CNXFINANCE', futures: ['NSE:FINNIFTY1!'], yahooSpot: '^CNXFIN', yahooFut: '^CNXFIN' },
  { id: 'sensex', label: 'BSE Sensex', region: 'India', spot: 'BSE:SENSEX', yahooSpot: '^BSESN' },
  { id: 'cnxit', label: 'Nifty IT', region: 'India', spot: 'NSE:CNXIT', yahooSpot: '^CNXIT' },
  { id: 'cnxenergy', label: 'Nifty Energy', region: 'India', spot: 'NSE:CNXENERGY', yahooSpot: '^CNXENERGY' },
  { id: 'midcap', label: 'Nifty MidCap 100', region: 'India', spot: 'NSE:CNXMIDCAP', futures: ['NSE:MIDCPNIFTY1!'], yahooSpot: '^NSEMDCP50', yahooFut: '^NSEMDCP50' },
  { id: 'smallcap', label: 'Nifty SmallCap 100', region: 'India', spot: 'NSE:CNXSMALLCAP', yahooSpot: '^NSEI' },
  { id: 'cnx500', label: 'Nifty 500', region: 'India', spot: 'NSE:CNX500', yahooSpot: '^NSEI' },
  // Volatility & Dollar
  { id: 'vix', label: 'CBOE VIX', region: 'Volatility & dollar', spot: 'CBOE:VIX', yahooSpot: '^VIX' },
  { id: 'indiavix', label: 'India VIX', region: 'Volatility & dollar', spot: 'NSE:INDIAVIX', yahooSpot: '^INDIAVIX' },
  { id: 'dxy', label: 'US Dollar Index (DXY)', region: 'Volatility & dollar', spot: 'TVC:DXY', futures: ['ICEUS:DX1!'], yahooSpot: 'DX-Y.NYB', yahooFut: 'DX-Y.NYB' },
];

const TV_SYMBOL_TO_YAHOO: Record<string, { sym: string; src: SymbolSource }> = {
  'SP:SPX': { sym: '^GSPC', src: 'yf' },
  'NASDAQ:NDX': { sym: '^NDX', src: 'yf' },
  'DJ:DJI': { sym: '^DJI', src: 'yf' },
  'TVC:RUT': { sym: '^RUT', src: 'yf' },
  'TSX:TX60': { sym: '^GSPTSE', src: 'yf' },
  'BMFBOVESPA:IBOV': { sym: '^BVSP', src: 'yf' },
  'FTSE:UKX': { sym: '^FTSE', src: 'yf' },
  'XETR:DAX': { sym: '^GDAXI', src: 'yf' },
  'EURONEXT:PX1': { sym: '^FCHI', src: 'yf' },
  'TVC:SX5E': { sym: '^STOXX50E', src: 'yf' },
  'SIX:SMI': { sym: '^SSMI', src: 'yf' },
  'TVC:IBEX35': { sym: '^IBEX', src: 'yf' },
  'TVC:NI225': { sym: '^N225', src: 'yf' },
  'TVC:HSI': { sym: '^HSI', src: 'yf' },
  'SSE:000001': { sym: '000001.SS', src: 'yf' },
  'SSE:000300': { sym: '000300.SS', src: 'yf' },
  'TVC:KOSPI': { sym: '^KS11', src: 'yf' },
  'ASX:XJO': { sym: '^AXJO', src: 'yf' },
  'TWSE:TAIEX': { sym: '^TWII', src: 'yf' },
  'NSE:NIFTY': { sym: '^NSEI', src: 'yf' },
  'NSE:NIFTYJR': { sym: '^NSEI', src: 'yf' },
  'NSE:BANKNIFTY': { sym: '^NSEBANK', src: 'yf' },
  'NSE:CNXFINANCE': { sym: '^CNXFIN', src: 'yf' },
  'BSE:SENSEX': { sym: '^BSESN', src: 'yf' },
  'NSE:CNXIT': { sym: '^CNXIT', src: 'yf' },
  'NSE:CNXENERGY': { sym: '^CNXENERGY', src: 'yf' },
  'NSE:CNXMIDCAP': { sym: '^NSEMDCP50', src: 'yf' },
  'NSE:CNXSMALLCAP': { sym: '^NSEI', src: 'yf' },
  'NSE:CNX500': { sym: '^NSEI', src: 'yf' },
  'NSE:INDIAVIX': { sym: '^INDIAVIX', src: 'yf' },
  'CBOE:VIX': { sym: '^VIX', src: 'yf' },
  'TVC:DXY': { sym: 'DX-Y.NYB', src: 'yf' },
  'ICEUS:DX1!': { sym: 'DX-Y.NYB', src: 'yf' },
  'CME_MINI:ES1!': { sym: 'ES=F', src: 'yf' },
  'CME_MINI:NQ1!': { sym: 'NQ=F', src: 'yf' },
  'CBOT_MINI:YM1!': { sym: 'YM=F', src: 'yf' },
  'CME_MINI:RTY1!': { sym: 'RTY=F', src: 'yf' },
  'EUREX:FDAX1!': { sym: '^GDAXI', src: 'yf' },
  'EUREX:FESX1!': { sym: '^STOXX50E', src: 'yf' },
  'ICEEUR:Z1!': { sym: '^FTSE', src: 'yf' },
  'OSE:NK2251!': { sym: '^N225', src: 'yf' },
  'HKEX:HSI1!': { sym: '^HSI', src: 'yf' },
  'SGX:CN1!': { sym: '000300.SS', src: 'yf' },
  'NSEIX:NIFTY1!': { sym: '^NSEI', src: 'yf' },
  'NSE:NIFTY1!': { sym: '^NSEI', src: 'yf' },
  'NSE:BANKNIFTY1!': { sym: '^NSEBANK', src: 'yf' },
  'NSE:FINNIFTY1!': { sym: '^CNXFIN', src: 'yf' },
  'NSE:MIDCPNIFTY1!': { sym: '^NSEMDCP50', src: 'yf' },
  'CBOE:VX1!': { sym: '^VIX', src: 'yf' },
};

interface CompanionBenchmarkSpec {
  ticker: string;
  label: string;
  countryCode: string;
  region: 'Americas' | 'Europe' | 'Asia-Pacific' | 'India' | 'Macro';
  isEquityIndex: boolean;
  kind: 'spot' | 'futures';
}

const COMPANION_SPOT_SPECS: CompanionBenchmarkSpec[] = [
  { ticker: 'NSE:NIFTY', label: 'Nifty 50', countryCode: 'IN', region: 'India', isEquityIndex: true, kind: 'spot' },
  { ticker: 'NSE:BANKNIFTY', label: 'Bank Nifty', countryCode: 'IN', region: 'India', isEquityIndex: true, kind: 'spot' },
  { ticker: 'NSE:CNXFINANCE', label: 'Nifty Fin Services', countryCode: 'IN', region: 'India', isEquityIndex: true, kind: 'spot' },
  { ticker: 'NSE:CNXMIDCAP', label: 'Nifty Midcap 100', countryCode: 'IN', region: 'India', isEquityIndex: true, kind: 'spot' },
  { ticker: 'BSE:SENSEX', label: 'BSE Sensex', countryCode: 'IN', region: 'India', isEquityIndex: true, kind: 'spot' },
  { ticker: 'SP:SPX', label: 'S&P 500', countryCode: 'US', region: 'Americas', isEquityIndex: true, kind: 'spot' },
  { ticker: 'NASDAQ:NDX', label: 'Nasdaq-100', countryCode: 'US', region: 'Americas', isEquityIndex: true, kind: 'spot' },
  { ticker: 'DJ:DJI', label: 'Dow Jones 30', countryCode: 'US', region: 'Americas', isEquityIndex: true, kind: 'spot' },
  { ticker: 'TVC:RUT', label: 'Russell 2000', countryCode: 'US', region: 'Americas', isEquityIndex: true, kind: 'spot' },
  { ticker: 'XETR:DAX', label: 'DAX 40', countryCode: 'DE', region: 'Europe', isEquityIndex: true, kind: 'spot' },
  { ticker: 'TVC:SX5E', label: 'Euro Stoxx 50', countryCode: 'EU', region: 'Europe', isEquityIndex: true, kind: 'spot' },
  { ticker: 'FTSE:UKX', label: 'FTSE 100', countryCode: 'UK', region: 'Europe', isEquityIndex: true, kind: 'spot' },
  { ticker: 'TVC:NI225', label: 'Nikkei 225', countryCode: 'JP', region: 'Asia-Pacific', isEquityIndex: true, kind: 'spot' },
  { ticker: 'TVC:HSI', label: 'Hang Seng', countryCode: 'HK', region: 'Asia-Pacific', isEquityIndex: true, kind: 'spot' },
  { ticker: 'SSE:000300', label: 'China CSI 300', countryCode: 'CN', region: 'Asia-Pacific', isEquityIndex: true, kind: 'spot' },
  { ticker: 'TVC:KOSPI', label: 'KOSPI', countryCode: 'KR', region: 'Asia-Pacific', isEquityIndex: true, kind: 'spot' },
  { ticker: 'NSE:INDIAVIX', label: 'India VIX', countryCode: 'VOL', region: 'India', isEquityIndex: false, kind: 'spot' },
  { ticker: 'CBOE:VIX', label: 'CBOE VIX', countryCode: 'VOL', region: 'Macro', isEquityIndex: false, kind: 'spot' },
  { ticker: 'TVC:DXY', label: 'Dollar Index (DXY)', countryCode: 'DXY', region: 'Macro', isEquityIndex: false, kind: 'spot' },
];

const COMPANION_FUTURES_SPECS: CompanionBenchmarkSpec[] = [
  { ticker: 'NSEIX:NIFTY1!', label: 'GIFT Nifty Fut', countryCode: 'IN', region: 'India', isEquityIndex: true, kind: 'futures' },
  { ticker: 'NSE:BANKNIFTY1!', label: 'Bank Nifty Fut', countryCode: 'IN', region: 'India', isEquityIndex: true, kind: 'futures' },
  { ticker: 'NSE:MIDCPNIFTY1!', label: 'Midcap Nifty Fut', countryCode: 'IN', region: 'India', isEquityIndex: true, kind: 'futures' },
  { ticker: 'NSE:FINNIFTY1!', label: 'FinNifty Fut', countryCode: 'IN', region: 'India', isEquityIndex: true, kind: 'futures' },
  { ticker: 'CME_MINI:ES1!', label: 'S&P 500 Fut', countryCode: 'US', region: 'Americas', isEquityIndex: true, kind: 'futures' },
  { ticker: 'CME_MINI:NQ1!', label: 'Nasdaq-100 Fut', countryCode: 'US', region: 'Americas', isEquityIndex: true, kind: 'futures' },
  { ticker: 'CBOT_MINI:YM1!', label: 'Dow 30 Fut', countryCode: 'US', region: 'Americas', isEquityIndex: true, kind: 'futures' },
  { ticker: 'CME_MINI:RTY1!', label: 'Russell 2000 Fut', countryCode: 'US', region: 'Americas', isEquityIndex: true, kind: 'futures' },
  { ticker: 'EUREX:FDAX1!', label: 'DAX 40 Fut', countryCode: 'DE', region: 'Europe', isEquityIndex: true, kind: 'futures' },
  { ticker: 'EUREX:FESX1!', label: 'Euro Stoxx 50 Fut', countryCode: 'EU', region: 'Europe', isEquityIndex: true, kind: 'futures' },
  { ticker: 'ICEEUR:Z1!', label: 'FTSE 100 Fut', countryCode: 'UK', region: 'Europe', isEquityIndex: true, kind: 'futures' },
  { ticker: 'OSE:NK2251!', label: 'Nikkei 225 Fut', countryCode: 'JP', region: 'Asia-Pacific', isEquityIndex: true, kind: 'futures' },
  { ticker: 'HKEX:HSI1!', label: 'Hang Seng Fut', countryCode: 'HK', region: 'Asia-Pacific', isEquityIndex: true, kind: 'futures' },
  { ticker: 'SGX:CN1!', label: 'China A50 Fut', countryCode: 'CN', region: 'Asia-Pacific', isEquityIndex: true, kind: 'futures' },
  { ticker: 'CBOE:VX1!', label: 'VIX Fut', countryCode: 'VOL', region: 'Macro', isEquityIndex: false, kind: 'futures' },
  { ticker: 'ICEUS:DX1!', label: 'Dollar Index Fut', countryCode: 'DXY', region: 'Macro', isEquityIndex: false, kind: 'futures' },
];

const COMPANION_ALL_SPECS: CompanionBenchmarkSpec[] = [
  ...COMPANION_SPOT_SPECS,
  ...COMPANION_FUTURES_SPECS,
];

const COMPANION_SPEC_BY_TICKER = new Map<string, CompanionBenchmarkSpec>(
  COMPANION_ALL_SPECS.map((s) => [s.ticker.toUpperCase(), s])
);

interface CompanionHeaderPairSpec {
  id: string;
  label: string;
  regionTag: string;
  spot: string;
  fut?: string;
  isVix?: boolean;
}

const COMPANION_HEADER_PAIRS: CompanionHeaderPairSpec[] = [
  { id: 'nifty', label: 'Nifty 50 / GIFT Nifty', regionTag: 'IN', spot: 'NSE:NIFTY', fut: 'NSEIX:NIFTY1!' },
  { id: 'banknifty', label: 'Bank Nifty', regionTag: 'IN', spot: 'NSE:BANKNIFTY', fut: 'NSE:BANKNIFTY1!' },
  { id: 'finnifty', label: 'Nifty Fin Services', regionTag: 'IN', spot: 'NSE:CNXFINANCE', fut: 'NSE:FINNIFTY1!' },
  { id: 'midcap', label: 'Nifty Midcap 100', regionTag: 'IN', spot: 'NSE:CNXMIDCAP', fut: 'NSE:MIDCPNIFTY1!' },
  { id: 'sensex', label: 'BSE Sensex', regionTag: 'IN', spot: 'BSE:SENSEX' },
  { id: 'indiavix', label: 'India VIX', regionTag: 'IN', spot: 'NSE:INDIAVIX', isVix: true },
  { id: 'spx', label: 'S&P 500', regionTag: 'US', spot: 'SP:SPX', fut: 'CME_MINI:ES1!' },
  { id: 'ndx', label: 'Nasdaq-100', regionTag: 'US', spot: 'NASDAQ:NDX', fut: 'CME_MINI:NQ1!' },
  { id: 'dji', label: 'Dow Jones 30', regionTag: 'US', spot: 'DJ:DJI', fut: 'CBOT_MINI:YM1!' },
  { id: 'rut', label: 'Russell 2000', regionTag: 'US', spot: 'TVC:RUT', fut: 'CME_MINI:RTY1!' },
  { id: 'dax', label: 'DAX 40', regionTag: 'EU', spot: 'XETR:DAX', fut: 'EUREX:FDAX1!' },
  { id: 'sx5e', label: 'Euro Stoxx 50', regionTag: 'EU', spot: 'TVC:SX5E', fut: 'EUREX:FESX1!' },
  { id: 'ukx', label: 'FTSE 100', regionTag: 'UK', spot: 'FTSE:UKX', fut: 'ICEEUR:Z1!' },
  { id: 'n225', label: 'Nikkei 225', regionTag: 'JP', spot: 'TVC:NI225', fut: 'OSE:NK2251!' },
  { id: 'hsi', label: 'Hang Seng', regionTag: 'HK', spot: 'TVC:HSI', fut: 'HKEX:HSI1!' },
  { id: 'csi', label: 'China CSI 300 / A50', regionTag: 'CN', spot: 'SSE:000300', fut: 'SGX:CN1!' },
  { id: 'kospi', label: 'KOSPI', regionTag: 'KR', spot: 'TVC:KOSPI' },
  { id: 'vix', label: 'CBOE VIX', regionTag: 'VOL', spot: 'CBOE:VIX', fut: 'CBOE:VX1!', isVix: true },
  { id: 'dxy', label: 'US Dollar Index (DXY)', regionTag: 'FX', spot: 'TVC:DXY', fut: 'ICEUS:DX1!' },
];

const REGION_TIMEZONE_META: Record<
  string,
  { tz: string; label: string; openMin: number; closeMin: number }
> = {
  Americas: { tz: 'America/New_York', label: 'New York ET', openMin: 9 * 60 + 30, closeMin: 16 * 60 },
  Europe: { tz: 'Europe/London', label: 'London / Frankfurt', openMin: 8 * 60, closeMin: 16 * 60 + 30 },
  'Asia-Pacific': { tz: 'Asia/Tokyo', label: 'Tokyo / HK', openMin: 9 * 60, closeMin: 15 * 60 + 30 },
  India: { tz: 'Asia/Kolkata', label: 'Mumbai IST', openMin: 9 * 60 + 15, closeMin: 15 * 60 + 30 },
};

function getRegionSessionStatus(region: string): { isOpen: boolean; label: string; timeStr: string } | null {
  const cfg = REGION_TIMEZONE_META[region];
  if (!cfg) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: cfg.tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const map: Record<string, string> = {};
    parts.forEach((p) => {
      map[p.type] = p.value;
    });
    const hh = Number(map.hour === '24' ? '0' : map.hour || 0);
    const mm = Number(map.minute || 0);
    const curMin = hh * 60 + mm;
    const weekday = map.weekday || 'Mon';
    const isWeekend = weekday === 'Sat' || weekday === 'Sun';
    const isOpen = !isWeekend && curMin >= cfg.openMin && curMin < cfg.closeMin;
    return {
      isOpen,
      label: isWeekend ? 'WEEKEND' : isOpen ? 'CASH OPEN' : 'CASH CLOSED',
      timeStr: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    };
  } catch {
    return null;
  }
}

interface TvMarketDef {
  path: string;
  label: string;
  kind: 'sort' | 'tickers';
  dedupe?: boolean;
  sort?: string;
  cols: TvCol[];
  lists: [string, string, (string | number)?][];
  regionMap?: Record<string, string>;
}

const RAW_MARKETS: Record<string, TvMarketDef> = {
  Crypto: {
    path: 'coin',
    label: 'List',
    kind: 'sort',
    dedupe: true,
    sort: 'market_cap_calc',
    cols: [
      { key: 'name', label: 'Coin', type: 'str', align: 'l' },
      { key: 'description', label: 'Name', type: 'str', align: 'l' },
      { key: '_weight', label: 'Dom %', type: 'weight' },
      { key: 'close', label: 'Price', type: 'num' },
      { key: 'change', label: 'Chg %', type: 'pct' },
      { key: 'volume', label: 'Volume', type: 'big' },
      { key: 'market_cap_calc', label: 'Mkt cap', type: 'big' },
    ],
    lists: [
      ['Top 100 by market cap', 'market_cap_calc', 100],
      ['Top 100 by volume', 'volume', 100],
      ['Top 300 by market cap', 'market_cap_calc', 300],
    ],
  },
  Forex: {
    path: 'forex',
    label: 'Group',
    kind: 'tickers',
    cols: [
      { key: 'name', label: 'Pair', type: 'str', align: 'l' },
      { key: 'description', label: 'Name', type: 'str', align: 'l' },
      { key: 'close', label: 'Price', type: 'num4' },
      { key: 'change', label: 'Chg %', type: 'pct' },
      { key: 'high', label: 'High', type: 'num4' },
      { key: 'low', label: 'Low', type: 'num4' },
      { key: 'Perf.1M', label: '1M %', type: 'pct' },
    ],
    lists: [
      [
        'USDINR & INR pairs',
        'FX_IDC:USDINR,FX_IDC:EURINR,FX_IDC:GBPINR,FX_IDC:JPYINR,FX_IDC:AEDINR,FX_IDC:CNYINR,FX_IDC:SGDINR,FX_IDC:CHFINR,FX_IDC:AUDINR,FX_IDC:CADINR,FX_IDC:SARINR',
      ],
      ['INR futures (NSE)', 'NSE:USDINR1!,NSE:EURINR1!,NSE:GBPINR1!,NSE:JPYINR1!', 'futures'],
      ['Dollar index (DXY)', 'TVC:DXY', 'cfd'],
      ['Dollar index futures (ICE)', 'ICEUS:DX1!,ICEUS:DX2!', 'futures'],
      [
        'USD vs majors',
        'FX:EURUSD,FX:GBPUSD,FX:USDJPY,FX_IDC:USDINR,FX:USDCHF,FX:USDCAD,FX:USDCNH,FX:USDMXN,FX:USDTRY,FX:USDZAR',
      ],
      ['Majors', 'FX:EURUSD,FX:GBPUSD,FX:USDJPY,FX:USDCHF,FX:AUDUSD,FX:USDCAD,FX:NZDUSD'],
      [
        'Crosses',
        'FX:EURGBP,FX:EURJPY,FX:GBPJPY,FX:EURCHF,FX:AUDJPY,FX:EURAUD,FX:GBPAUD,FX:CADJPY,FX:CHFJPY,FX:NZDJPY',
      ],
    ],
  },
  Commodities: {
    path: 'futures',
    label: 'Group',
    kind: 'tickers',
    cols: [
      { key: 'name', label: 'Contract', type: 'str', align: 'l' },
      { key: 'description', label: 'Name', type: 'str', align: 'l' },
      { key: 'close', label: 'Price', type: 'num' },
      { key: 'change', label: 'Chg %', type: 'pct' },
      { key: '_gap', label: 'Gap %', type: 'pct' },
      { key: 'volume', label: 'Volume', type: 'big' },
      { key: 'high', label: 'High', type: 'num' },
      { key: 'low', label: 'Low', type: 'num' },
    ],
    lists: [
      ['Metals', 'COMEX:GC1!,COMEX:SI1!,COMEX:HG1!,NYMEX:PL1!,NYMEX:PA1!'],
      ['Energy', 'NYMEX:CL1!,NYMEX:BZ1!,NYMEX:NG1!,NYMEX:RB1!,NYMEX:HO1!'],
      ['Agriculture', 'CBOT:ZC1!,CBOT:ZW1!,CBOT:ZS1!,ICEUS:KC1!,ICEUS:SB1!,ICEUS:CT1!'],
      ['India MCX', 'MCX:GOLD1!,MCX:SILVER1!,MCX:CRUDEOIL1!,MCX:NATURALGAS1!,MCX:COPPER1!'],
    ],
  },
  'Global indices': {
    path: 'global',
    label: 'Region',
    kind: 'tickers',
    cols: GLOBAL_COLS_BY_PRESET.intraday,
    lists: [
      ['Americas', 'SP:SPX,NASDAQ:NDX,DJ:DJI,TVC:RUT,TSX:TX60,BMFBOVESPA:IBOV'],
      ['Europe', 'FTSE:UKX,XETR:DAX,EURONEXT:PX1,TVC:SX5E,SIX:SMI,TVC:IBEX35'],
      ['Asia-Pacific', 'TVC:NI225,TVC:HSI,SSE:000001,SSE:000300,TVC:KOSPI,ASX:XJO,TWSE:TAIEX'],
      [
        'India',
        'NSE:NIFTY,NSE:NIFTYJR,NSE:CNX500,NSE:CNXMIDCAP,NSE:CNXSMALLCAP,NSE:BANKNIFTY,NSE:CNXFINANCE,NSE:CNXIT,NSE:CNXENERGY,BSE:SENSEX,NSE:INDIAVIX',
      ],
      ['Volatility & dollar', 'CBOE:VIX,TVC:DXY,NSE:INDIAVIX'],
    ],
  },
  'Index futures': {
    path: 'futures',
    label: 'Region',
    kind: 'tickers',
    cols: GLOBAL_COLS_BY_PRESET.intraday,
    lists: [
      ['Americas', 'CME_MINI:ES1!,CME_MINI:NQ1!,CBOT_MINI:YM1!,CME_MINI:RTY1!'],
      ['Europe', 'EUREX:FDAX1!,EUREX:FESX1!,ICEEUR:Z1!'],
      ['Asia-Pacific', 'OSE:NK2251!,HKEX:HSI1!,SGX:CN1!'],
      ['India', 'NSEIX:NIFTY1!,NSE:NIFTY1!,NSE:BANKNIFTY1!,NSE:MIDCPNIFTY1!,NSE:FINNIFTY1!'],
      ['Volatility & dollar', 'ICEUS:DX1!'],
    ],
  },
  Bonds: {
    path: 'bond',
    label: 'Group',
    kind: 'tickers',
    cols: [
      { key: 'name', label: 'Bond', type: 'str', align: 'l' },
      { key: 'description', label: 'Name', type: 'str', align: 'l' },
      { key: 'close', label: 'Yield %', type: 'num3' },
      { key: 'change', label: 'Chg %', type: 'pct' },
      { key: '_gap', label: 'Gap %', type: 'pct' },
      { key: 'high', label: 'High', type: 'num3' },
      { key: 'low', label: 'Low', type: 'num3' },
    ],
    lists: [
      ['US yield curve', 'TVC:US01Y,TVC:US02Y,TVC:US05Y,TVC:US10Y,TVC:US30Y'],
      [
        '10-year, major countries',
        'TVC:US10Y,TVC:GB10Y,TVC:DE10Y,TVC:JP10Y,TVC:IN10Y,TVC:FR10Y,TVC:IT10Y,TVC:CN10Y,TVC:AU10Y,TVC:CA10Y',
      ],
    ],
  },
};

for (const k of ['Global indices', 'Index futures']) {
  const m = RAW_MARKETS[k];
  const rMap: Record<string, string> = {};
  m.lists.forEach((l) =>
    l[1].split(',').forEach((t) => {
      if (!rMap[t]) rMap[t] = l[0];
    })
  );
  m.regionMap = rMap;
  const all = [...new Set(m.lists.flatMap((l) => l[1].split(',')))].join(',');
  m.lists.unshift(['All regions', all, m.path]);
}

function fmtBig(v: unknown) {
  const n = Number(v);
  if (v == null || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e12) return (n / 1e12).toFixed(2) + 'T';
  if (a >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

function fmtNum(v: unknown, d = 2) {
  const n = Number(v);
  if (v == null || !Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

interface TvMarketViewProps {
  theme: 'slate' | 'paper';
  macroSignals: MacroSignal[];
  snapshotStale: boolean;
  snapshotAt: number;
  snapshotError: string;
  alertSound: boolean;
  alertsOpen: boolean;
  onToggleAlertsOpen: () => void;
  onToggleAlertSound: (on: boolean) => void;
  onSelectSymbol?: (sym: string, src: SymbolSource) => void;
  onSimulateSymbol?: (sym: string, src: SymbolSource) => void;
  onOpenMultiChart?: (slots: MultiChartSlot[]) => void;
  onToast?: (msg: string) => void;
}

function resolveTvRowTarget(
  r: Record<string, any>,
  mode: string,
  country: string
): { sym: string; src: SymbolSource } | null {
  const rawName = String(r.name || '').trim();
  const full = String(r.full || '').trim().toUpperCase();
  if (full && TV_SYMBOL_TO_YAHOO[full]) {
    return TV_SYMBOL_TO_YAHOO[full];
  }
  if (!rawName && !full) return null;
  if (mode === 'Crypto') {
    const clean = rawName.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean) return null;
    return { sym: clean.endsWith('USDT') ? clean : `${clean}USDT`, src: 'bn' };
  }
  if (mode === 'Stock indices') {
    if (country === 'India') {
      return { sym: rawName.replace(/\.NS$/i, '').toUpperCase(), src: 'nse' };
    }
    if (country === 'United States') return { sym: rawName, src: 'yf' };
    if (country === 'United Kingdom') return { sym: `${rawName}.L`, src: 'yf' };
    if (country === 'Germany') return { sym: `${rawName}.DE`, src: 'yf' };
    if (country === 'France') return { sym: `${rawName}.PA`, src: 'yf' };
    if (country === 'Switzerland') return { sym: `${rawName}.SW`, src: 'yf' };
    if (country === 'Spain') return { sym: `${rawName}.MC`, src: 'yf' };
    if (country === 'China') return { sym: `${rawName}.${full.startsWith('SZSE:') ? 'SZ' : 'SS'}`, src: 'yf' };
    if (country === 'Taiwan') return { sym: `${rawName}.TW`, src: 'yf' };
    if (country === 'Eurozone') {
      if (full.startsWith('XETR:')) return { sym: `${rawName}.DE`, src: 'yf' };
      if (full.startsWith('BME:')) return { sym: `${rawName}.MC`, src: 'yf' };
      if (full.startsWith('MIL:')) return { sym: `${rawName}.MI`, src: 'yf' };
      if (full.startsWith('OMXHEX:')) return { sym: `${rawName}.HE`, src: 'yf' };
      return { sym: `${rawName}.PA`, src: 'yf' };
    }
    if (country === 'Japan') return { sym: `${rawName}.T`, src: 'yf' };
    if (country === 'Hong Kong') return { sym: `${rawName}.HK`, src: 'yf' };
    if (country === 'Australia') return { sym: `${rawName}.AX`, src: 'yf' };
    if (country === 'Canada') return { sym: `${rawName}.TO`, src: 'yf' };
    if (country === 'Brazil') return { sym: `${rawName}.SA`, src: 'yf' };
    if (country === 'South Korea') return { sym: `${rawName}.KS`, src: 'yf' };
    return { sym: rawName, src: 'yf' };
  }
  if (mode === 'Forex') {
    if (full === 'TVC:DXY' || full === 'ICEUS:DX1!') return { sym: 'DX-Y.NYB', src: 'yf' };
    if (/^[A-Z]{6}$/i.test(rawName)) return { sym: `${rawName.toUpperCase()}=X`, src: 'yf' };
  }
  if (mode === 'Commodities') {
    const clean = rawName.replace(/1!$/, '').toUpperCase();
    if (['GC', 'SI', 'HG', 'PL', 'PA', 'CL', 'BZ', 'NG', 'RB', 'HO', 'ZC', 'ZW', 'ZS', 'KC', 'SB', 'CT'].includes(clean)) {
      return { sym: `${clean}=F`, src: 'yf' };
    }
  }
  return { sym: rawName, src: 'yf' };
}

export const TvMarketView: React.FC<TvMarketViewProps> = ({
  theme,
  macroSignals,
  snapshotStale,
  snapshotAt,
  snapshotError,
  alertSound,
  alertsOpen,
  onToggleAlertsOpen,
  onToggleAlertSound,
  onSelectSymbol,
  onSimulateSymbol,
  onOpenMultiChart,
  onToast,
}) => {
  const { watchlist, addWatchlistItem } = useAppData();
  const [mode, setMode] = useState<string>('Stock indices');
  const [country, setCountry] = useState<string>('India');
  const [idxPos, setIdxPos] = useState<number>(0);
  const [code, setCode] = useState<string>(STOCKS['India'].idx[0][1]);
  const [path, setPath] = useState<string>(STOCKS['India'].market);
  const [proxy, setProxy] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [sectorFilter, setSectorFilter] = useState<string>('all');
  const [regionFilter, setRegionFilter] = useState<string>('all');
  const [globalTypeFilter, setGlobalTypeFilter] = useState<'all' | 'spot' | 'futures'>('all');
  const [directionFilter, setDirectionFilter] = useState<'all' | 'gainers' | 'losers' | 'gap_up' | 'gap_dn'>('all');
  const [stockPreset, setStockPreset] = useState<StockTablePreset>('overview');
  const [globalPreset, setGlobalPreset] = useState<GlobalTablePreset>('intraday');
  const [displayMode, setDisplayMode] = useState<DisplayMode>('table');

  const [rows, setRows] = useState<Record<string, any>[]>([]);
  const [sortKey, setSortKey] = useState<string>('market_cap_basic');
  const [sortDir, setSortDir] = useState<number>(-1);
  const [loading, setLoading] = useState<boolean>(false);
  const [status, setStatus] = useState<string>('Loading Nifty 50…');
  const [statusErr, setStatusErr] = useState<boolean>(false);

  // Always-present Global Indices & Futures Header Table
  const [companionCollapsed, setCompanionCollapsed] = useState<boolean>(false);
  const [companionRows, setCompanionRows] = useState<Record<string, any>[]>([]);
  const [companionLoading, setCompanionLoading] = useState<boolean>(false);
  const [companionError, setCompanionError] = useState<string>('');
  const [companionAt, setCompanionAt] = useState<number>(0);
  const companionAtRef = useRef<number>(0);

  const cacheRef = useRef<Map<string, { rows: Record<string, any>[]; at: number }>>(new Map());
  const fetchedBatchesRef = useRef<
    Map<string, { label: string; rows: Record<string, any>[]; at: number }>
  >(new Map());
  const [fetchedVersion, setFetchedVersion] = useState(0);
  const activeKeyRef = useRef<string>('');
  const constituentsSectionRef = useRef<HTMLElement>(null);

  const isGlobalOrFuturesMode =
    mode === 'Global indices & futures' || mode === 'Global indices' || mode === 'Index futures';

  const curSpec = useMemo(() => {
    if (mode === 'Stock indices') {
      const r = STOCKS[country];
      const safeIdx = Math.min(idxPos, r.idx.length - 1);
      return {
        type: 'stock' as const,
        market: r.market,
        cols: STOCK_COLS_BY_PRESET[stockPreset],
        path: path.trim() || r.market,
        code: code.trim(),
        name: r.idx[safeIdx]?.[0] || country,
        manual: !!r.manual,
        sort: 'market_cap_basic',
        dedupe: false,
        limit: 1000,
        regionMap: undefined,
      };
    }
    if (mode === 'Global indices & futures') {
      const spotLists = RAW_MARKETS['Global indices'].lists;
      const safeIdx = Math.min(idxPos, spotLists.length - 1);
      const regionName = spotLists[safeIdx]?.[0] || 'All regions';
      return {
        type: 'paired_global' as const,
        market: 'global+futures',
        cols: GLOBAL_COLS_BY_PRESET[globalPreset],
        path: 'global+futures',
        code: regionName,
        name: `Global Indices & Futures · ${regionName}`,
        manual: false,
        sort: '_ord',
        dedupe: false,
        limit: 100,
        regionMap: undefined,
      };
    }
    const m = RAW_MARKETS[mode];
    const safeIdx = Math.min(idxPos, m.lists.length - 1);
    const l = m.lists[safeIdx] || m.lists[0];
    return {
      type: m.kind,
      market: m.path,
      cols:
        mode === 'Global indices' || mode === 'Index futures'
          ? GLOBAL_COLS_BY_PRESET[globalPreset]
          : m.cols,
      path: path.trim() || m.path,
      code: code.trim(),
      name: `${mode} · ${l[0]}`,
      manual: false,
      sort: m.sort || null,
      dedupe: !!m.dedupe,
      limit: typeof l[2] === 'number' ? l[2] : 100,
      regionMap: m.regionMap,
    };
  }, [mode, country, idxPos, code, path, stockPreset, globalPreset]);

  const activeCols = useMemo(() => {
    if (mode === 'Stock indices') return STOCK_COLS_BY_PRESET[stockPreset];
    if (mode === 'Global indices & futures' || mode === 'Global indices' || mode === 'Index futures') {
      return GLOBAL_COLS_BY_PRESET[globalPreset];
    }
    return RAW_MARKETS[mode].cols;
  }, [mode, stockPreset, globalPreset]);

  const syncDefaults = (nextMode: string, nextCountry: string, nextIdx: number) => {
    if (nextMode === 'Stock indices') {
      const r = STOCKS[nextCountry];
      const i = Math.min(nextIdx, r.idx.length - 1);
      setCode(r.idx[i][1]);
      setPath(r.market);
      return {
        code: r.idx[i][1],
        path: r.market,
        manual: !!r.manual,
        type: 'stock',
        name: r.idx[i][0],
      };
    }
    if (nextMode === 'Global indices & futures') {
      const lists = RAW_MARKETS['Global indices'].lists;
      const i = Math.min(nextIdx, lists.length - 1);
      const regionName = lists[i]?.[0] || 'All regions';
      setCode(regionName);
      setPath('global+futures');
      return {
        code: regionName,
        path: 'global+futures',
        manual: false,
        type: 'paired_global',
        name: `Global Indices & Futures · ${regionName}`,
      };
    }
    const r = RAW_MARKETS[nextMode];
    const i = Math.min(nextIdx, r.lists.length - 1);
    const l = r.lists[i];
    const nextCode = l[1];
    const nextPath = typeof l[2] === 'string' ? l[2] : r.path;
    setCode(nextCode);
    setPath(nextPath);
    return {
      code: nextCode,
      path: nextPath,
      manual: false,
      type: r.kind,
      name: `${nextMode} · ${l[0]}`,
    };
  };

  const runLoad = useCallback(
    async (
      force: boolean,
      overrideSpec?: {
        type: string;
        path: string;
        code: string;
        name: string;
        cols: TvCol[];
        sort: string | null;
        dedupe: boolean;
        limit: number;
        regionMap?: Record<string, string>;
        market: string;
      }
    ) => {
      const c = overrideSpec || curSpec;
      if (!c.code && c.type !== 'sort') {
        setStatus('Enter a code or tickers under Advanced.');
        setStatusErr(true);
        return;
      }
      const key = `${c.type}|${c.path}|${c.code}|${c.name}`;
      activeKeyRef.current = key;
      const show = (list: Record<string, any>[], at: number, tag = '') => {
        setRows(list);
        setSectorFilter('all');
        setRegionFilter('all');
        setGlobalTypeFilter('all');
        setDirectionFilter('all');
        if (c.type === 'paired_global') {
          setSortKey('_ord');
          setSortDir(1);
        } else {
          setSortKey(c.type === 'tickers' ? '_ord' : c.sort || c.cols[2].key);
          setSortDir(c.type === 'tickers' ? 1 : -1);
        }
        setStatus(`${list.length} rows · ${c.name} · fetched ${istStamp(at)}${tag}`);
        setStatusErr(false);
      };

      const cached = cacheRef.current.get(key);
      if (!force && cached) {
        show(cached.rows, cached.at, ' (cached)');
        return;
      }

      setLoading(true);
      setStatus('Loading…');
      setStatusErr(false);
      try {
        if (c.type === 'paired_global') {
          const regionChoice = c.code || 'All regions';
          const spotList =
            RAW_MARKETS['Global indices'].lists.find((x) => x[0] === regionChoice) ||
            RAW_MARKETS['Global indices'].lists[0];
          const futList = RAW_MARKETS['Index futures'].lists.find((x) => x[0] === regionChoice);
          const spotTickers = String(spotList?.[1] || '')
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean);
          const futTickers = String(futList?.[1] || '')
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean);

          const spotMapRegion = RAW_MARKETS['Global indices'].regionMap || {};
          const futMapRegion = RAW_MARKETS['Index futures'].regionMap || {};

          const scanOne = async (
            scanPath: 'global' | 'futures',
            tickers: string[],
            kind: 'spot' | 'futures',
            regionLookup: Record<string, string>
          ) => {
            if (!tickers.length) return [] as Record<string, any>[];
            const bodyObj = {
              columns: GLOBAL_SCAN_FIELDS,
              ignore_unknown_fields: true,
              options: { lang: 'en' },
              range: [0, Math.max(tickers.length, 1)],
              symbols: { tickers, query: { types: [] } },
            };
            const j = await postTradingViewScan(
              `https://scanner.tradingview.com/${scanPath}/scan`,
              JSON.stringify(bodyObj),
              proxy
            );
            return (j.data || []).map((x: { s: string; d: unknown[] }, n: number) => {
              const o: Record<string, any> = {
                _ord: (kind === 'spot' ? 0 : 1000) + n,
                full: x.s,
                _kind: kind,
                _kindLabel: kind === 'spot' ? 'Spot' : 'Futures',
                region: regionLookup[x.s] || '',
              };
              GLOBAL_SCAN_FIELDS.forEach((f, i) => {
                o[f] = x.d[i];
              });
              return o;
            });
          };

          const [spotRows, futRows] = await Promise.all([
            scanOne('global', spotTickers, 'spot', spotMapRegion),
            scanOne('futures', futTickers, 'futures', futMapRegion),
          ]);
          const combined = [...spotRows, ...futRows];
          if (!combined.length) {
            throw new Error('No global index or futures quotes returned.');
          }
          const nowTs = Date.now();
          cacheRef.current.set(key, { rows: combined, at: nowTs });
          fetchedBatchesRef.current.set(key, { label: c.name, rows: combined, at: nowTs });
          setFetchedVersion((v) => v + 1);
          if (activeKeyRef.current !== key) return;
          show(combined, nowTs);
          return;
        }

        const useGlobalFields =
          c.type === 'tickers' && (c.path === 'global' || c.path === 'futures') && c.regionMap;
        const fields =
          c.type === 'stock'
            ? STOCK_SCAN_FIELDS
            : useGlobalFields
              ? GLOBAL_SCAN_FIELDS
              : [
                  ...new Set([
                    ...c.cols.map((x) => x.key).filter((k) => k !== 'region' && !k.startsWith('_')),
                    ...(c.path !== 'coin' ? ['open', 'gap', 'change_abs'] : []),
                    'currency',
                  ]),
                ];

        const bodyObj: Record<string, any> = {
          columns: fields,
          ignore_unknown_fields: true,
          options: { lang: 'en' },
        };
        if (c.type === 'stock') {
          bodyObj.range = [0, 1000];
          bodyObj.sort = { sortBy: 'market_cap_basic', sortOrder: 'desc' };
          bodyObj.symbols = { symbolset: ['SYML:' + c.code], query: { types: [] } };
          if (c.market && c.market !== 'global') {
            bodyObj.markets = [c.market];
          }
        } else if (c.type === 'tickers') {
          const t = c.code
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean);
          bodyObj.range = [0, Math.max(t.length, 1)];
          bodyObj.symbols = { tickers: t, query: { types: [] } };
        } else {
          bodyObj.range = [0, c.limit * (c.dedupe ? 3 : 1)];
          bodyObj.sort = { sortBy: c.code || c.sort, sortOrder: 'desc' };
          bodyObj.symbols = { query: { types: [] }, tickers: [] };
        }

        const j = await postTradingViewScan(
          `https://scanner.tradingview.com/${c.path}/scan`,
          JSON.stringify(bodyObj),
          proxy
        );
        const rowKind = c.path === 'futures' ? 'futures' : 'spot';
        let list = (j.data || []).map((x: { s: string; d: unknown[] }, n: number) => {
          const o: Record<string, any> = {
            _ord: n,
            full: x.s,
            _kind: rowKind,
            _kindLabel: rowKind === 'futures' ? 'Futures' : 'Spot',
          };
          fields.forEach((f, i) => {
            o[f] = x.d[i];
          });
          if (c.regionMap) o.region = c.regionMap[x.s] || '';
          return o;
        });
        if (c.dedupe) {
          const seen = new Set<string>();
          list = list
            .filter((o: Record<string, any>) => !seen.has(o.name) && seen.add(o.name))
            .slice(0, c.limit);
        }
        if (!list.length) {
          throw new Error(
            'Nothing returned. The code, tickers or scanner path may be wrong; edit them under Advanced.'
          );
        }
        const nowTs = Date.now();
        cacheRef.current.set(key, { rows: list, at: nowTs });
        fetchedBatchesRef.current.set(key, { label: c.name, rows: list, at: nowTs });
        setFetchedVersion((v) => v + 1);
        if (activeKeyRef.current !== key) return;
        show(list, nowTs);
      } catch (e) {
        setRows([]);
        setStatus(
          `Could not load: ${
            e instanceof Error ? e.message : String(e)
          }. If this is a browser/CORS error, set a proxy prefix under Advanced.`
        );
        setStatusErr(true);
      } finally {
        setLoading(false);
      }
    },
    [curSpec, proxy]
  );

  // Auto-load initial list (Nifty 50)
  const mountedRef = useRef(false);
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      runLoad(false);
    }
  }, [runLoad]);

  // Live Binance !miniTicker@arr WebSocket updates whenever TradingView Market Scanner is in Crypto mode
  useEffect(() => {
    if (mode !== 'Crypto') return;
    return subscribeMiniTickers((snap) => {
      setRows((prev) => {
        if (!prev.length) return prev;
        let dirty = false;
        const next = prev.map((r) => {
          const rawName = String(r.name || '').trim().toUpperCase();
          if (!rawName) return r;
          const candidates = rawName.endsWith('USDT')
            ? [rawName]
            : rawName.endsWith('USD')
              ? [`${rawName.slice(0, -3)}USDT`, rawName]
              : [`${rawName}USDT`];
          let tick = undefined;
          for (const symCandidate of candidates) {
            tick = snap.get(symCandidate);
            if (tick) break;
          }
          if (!tick || tick.price === Number(r.close)) return r;
          dirty = true;
          return {
            ...r,
            close: tick.price,
            change: tick.chgPct24h,
            high: tick.high24h,
            low: tick.low24h,
          };
        });
        return dirty ? next : prev;
      });
    });
  }, [mode]);

  const loadCompanionGlobal = useCallback(
    async (force = false) => {
      const now = Date.now();
      if (!force && companionAtRef.current > 0 && now - companionAtRef.current < 45_000) {
        return;
      }
      setCompanionLoading(true);
      setCompanionError('');
      try {
        const spotTickers = COMPANION_SPOT_SPECS.map((s) => s.ticker);
        const futTickers = COMPANION_FUTURES_SPECS.map((s) => s.ticker);
        const orderIndex = new Map<string, number>(
          COMPANION_ALL_SPECS.map((s, idx) => [s.ticker.toUpperCase(), idx])
        );

        const fetchGroup = async (scanPath: 'global' | 'futures', tickers: string[]) => {
          const bodyObj = {
            columns: GLOBAL_SCAN_FIELDS,
            ignore_unknown_fields: true,
            options: { lang: 'en' },
            range: [0, tickers.length + 5],
            symbols: { tickers, query: { types: [] } },
          };
          const j = await postTradingViewScan(
            `https://scanner.tradingview.com/${scanPath}/scan`,
            JSON.stringify(bodyObj),
            proxy
          );
          return (j.data || []).map((x: { s: string; d: unknown[] }) => {
            const fullUpper = String(x.s || '').toUpperCase();
            const spec = COMPANION_SPEC_BY_TICKER.get(fullUpper);
            const kind = spec?.kind || (scanPath === 'futures' ? 'futures' : 'spot');
            const o: Record<string, any> = {
              _ord: orderIndex.get(fullUpper) ?? 999,
              full: x.s,
              _label: spec?.label || '',
              _countryCode: spec?.countryCode || '',
              _kind: kind,
              _kindLabel: kind === 'futures' ? 'Futures' : 'Spot',
              region: spec?.region || 'Macro',
              _isEquityIndex: spec?.isEquityIndex ?? false,
            };
            GLOBAL_SCAN_FIELDS.forEach((f, i) => {
              o[f] = x.d[i];
            });
            const cl = Number(o.close);
            const hiDay = Number(o.high);
            const loDay = Number(o.low);
            o._dayRange =
              Number.isFinite(hiDay) &&
              Number.isFinite(loDay) &&
              Number.isFinite(cl) &&
              hiDay > loDay
                ? Math.max(0, Math.min(100, ((cl - loDay) / (hiDay - loDay)) * 100))
                : null;
            return o;
          });
        };

        const [spotRes, futRes] = await Promise.all([
          fetchGroup('global', spotTickers),
          fetchGroup('futures', futTickers),
        ]);
        const mapped = [...spotRes, ...futRes].sort(
          (a: Record<string, any>, b: Record<string, any>) => a._ord - b._ord
        );

        const ts = Date.now();
        companionAtRef.current = ts;
        setCompanionAt(ts);
        setCompanionRows(mapped);
      } catch (err) {
        setCompanionError(err instanceof Error ? err.message : 'Unable to fetch global indices & futures');
      } finally {
        setCompanionLoading(false);
      }
    },
    [proxy]
  );

  useEffect(() => {
    loadCompanionGlobal(false);
    const id = window.setInterval(() => {
      loadCompanionGlobal(true);
    }, 60_000);
    return () => window.clearInterval(id);
  }, [loadCompanionGlobal]);

  const handleModeChange = (nextMode: string) => {
    setMode(nextMode);
    setIdxPos(0);
    if (nextMode === 'Global indices & futures') {
      setDisplayMode('matrix');
    } else if (nextMode === 'Global indices' || nextMode === 'Index futures') {
      setDisplayMode('grid');
    } else if (nextMode !== 'Stock indices' && nextMode !== 'Crypto') {
      setDisplayMode('table');
    } else {
      setDisplayMode('table');
    }
    const meta = syncDefaults(nextMode, country, 0);
    if (nextMode === 'Stock indices') {
      const r = STOCKS[country];
      if (meta.manual) {
        setRows([]);
        setStatus('Press Load to fetch (manual for Indian indices).');
      } else {
        runLoad(false, {
          type: 'stock',
          path: meta.path,
          code: meta.code,
          name: meta.name,
          cols: STOCK_COLS_BY_PRESET[stockPreset],
          sort: 'market_cap_basic',
          dedupe: false,
          limit: 1000,
          market: r.market,
        });
      }
    } else if (nextMode === 'Global indices & futures') {
      runLoad(false, {
        type: 'paired_global',
        path: 'global+futures',
        code: meta.code,
        name: meta.name,
        cols: GLOBAL_COLS_BY_PRESET[globalPreset],
        sort: '_ord',
        dedupe: false,
        limit: 100,
        market: 'global+futures',
      });
    } else {
      const m = RAW_MARKETS[nextMode];
      runLoad(false, {
        type: m.kind,
        path: meta.path,
        code: meta.code,
        name: meta.name,
        cols:
          nextMode === 'Global indices' || nextMode === 'Index futures'
            ? GLOBAL_COLS_BY_PRESET[globalPreset]
            : m.cols,
        sort: m.sort || null,
        dedupe: !!m.dedupe,
        limit: typeof m.lists[0][2] === 'number' ? m.lists[0][2] : 100,
        regionMap: m.regionMap,
        market: m.path,
      });
    }
  };

  const handleCountryChange = (nextCountry: string) => {
    setCountry(nextCountry);
    setIdxPos(0);
    const r = STOCKS[nextCountry];
    const meta = syncDefaults('Stock indices', nextCountry, 0);
    if (r.manual) {
      setRows([]);
      setStatus('Press Load to fetch (manual for Indian indices).');
      setStatusErr(false);
    } else {
      runLoad(false, {
        type: 'stock',
        path: meta.path,
        code: meta.code,
        name: meta.name,
        cols: STOCK_COLS_BY_PRESET[stockPreset],
        sort: 'market_cap_basic',
        dedupe: false,
        limit: 1000,
        market: r.market,
      });
    }
  };

  const handleIndexChange = (nextIdx: number) => {
    setIdxPos(nextIdx);
    const meta = syncDefaults(mode, country, nextIdx);
    if (mode === 'Stock indices') {
      const r = STOCKS[country];
      if (r.manual) {
        setRows([]);
        setStatus('Press Load to fetch (manual for Indian indices).');
      } else {
        runLoad(false, {
          type: 'stock',
          path: meta.path,
          code: meta.code,
          name: meta.name,
          cols: STOCK_COLS_BY_PRESET[stockPreset],
          sort: 'market_cap_basic',
          dedupe: false,
          limit: 1000,
          market: r.market,
        });
      }
    } else if (mode === 'Global indices & futures') {
      runLoad(false, {
        type: 'paired_global',
        path: 'global+futures',
        code: meta.code,
        name: meta.name,
        cols: GLOBAL_COLS_BY_PRESET[globalPreset],
        sort: '_ord',
        dedupe: false,
        limit: 100,
        market: 'global+futures',
      });
    } else {
      const m = RAW_MARKETS[mode];
      runLoad(false, {
        type: m.kind,
        path: meta.path,
        code: meta.code,
        name: meta.name,
        cols:
          mode === 'Global indices' || mode === 'Index futures'
            ? GLOBAL_COLS_BY_PRESET[globalPreset]
            : m.cols,
        sort: m.sort || null,
        dedupe: !!m.dedupe,
        limit: typeof m.lists[nextIdx]?.[2] === 'number' ? (m.lists[nextIdx][2] as number) : 100,
        regionMap: m.regionMap,
        market: m.path,
      });
    }
  };

  const openGlobalMatrix = () => {
    setMode('Global indices & futures');
    setIdxPos(0);
    setDisplayMode('matrix');
    const meta = syncDefaults('Global indices & futures', country, 0);
    runLoad(false, {
      type: 'paired_global',
      path: 'global+futures',
      code: meta.code,
      name: meta.name,
      cols: GLOBAL_COLS_BY_PRESET[globalPreset],
      sort: '_ord',
      dedupe: false,
      limit: 100,
      market: 'global+futures',
    });
  };

  const openIndexConstituents = useCallback(
    (ticker: string, fallbackLabel?: string): boolean => {
      const resolved = resolveIndexConstituentSpec(ticker);
      if (!resolved) return false;
      setMode('Stock indices');
      setCountry(resolved.country);
      setIdxPos(resolved.idxPos);
      setCode(resolved.code);
      setPath(resolved.market);
      setDisplayMode('table');
      runLoad(false, {
        type: 'stock',
        path: resolved.market,
        code: resolved.code,
        name: resolved.name,
        cols: STOCK_COLS_BY_PRESET[stockPreset],
        sort: 'market_cap_basic',
        dedupe: false,
        limit: 1000,
        market: resolved.market,
      });
      onToast?.(`Fetching ${fallbackLabel || resolved.name} constituents…`);
      window.setTimeout(() => {
        constituentsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
      return true;
    },
    [runLoad, stockPreset, onToast]
  );

  const mcapField = mode === 'Crypto' ? 'market_cap_calc' : 'market_cap_basic';
  const hasMarketCapData = useMemo(
    () => (mode === 'Stock indices' || mode === 'Crypto') && rows.some((r) => Number(r[mcapField]) > 0),
    [mode, rows, mcapField]
  );

  // Enrich rows with Weight %, Day Range %, 52W Range Position %, and Open Gap % (non-Crypto)
  const enrichedRows = useMemo<Record<string, any>[]>(() => {
    const totalMcap = rows.reduce((a, r) => {
      const m = Number(r[mcapField]);
      return Number.isFinite(m) && m > 0 ? a + m : a;
    }, 0);
    const allowGap = mode !== 'Crypto';

    return rows.map((r): Record<string, any> => {
      const m = Number(r[mcapField]);
      const weight =
        totalMcap > 0 && Number.isFinite(m) && m > 0 ? (m / totalMcap) * 100 : null;
      const hi52 = Number(r.price_52_week_high);
      const lo52 = Number(r.price_52_week_low);
      const hiDay = Number(r.high);
      const loDay = Number(r.low);
      const op = Number(r.open);
      const cl = Number(r.close);
      const chg = Number(r.change);
      const chgAbs = Number(r.change_abs);
      const range52 =
        Number.isFinite(hi52) &&
        Number.isFinite(lo52) &&
        Number.isFinite(cl) &&
        hi52 > lo52
          ? Math.max(0, Math.min(100, ((cl - lo52) / (hi52 - lo52)) * 100))
          : null;
      const dayRange =
        Number.isFinite(hiDay) &&
        Number.isFinite(loDay) &&
        Number.isFinite(cl) &&
        hiDay > loDay
          ? Math.max(0, Math.min(100, ((cl - loDay) / (hiDay - loDay)) * 100))
          : null;
      const distHi52 =
        Number.isFinite(hi52) && hi52 > 0 && Number.isFinite(cl)
          ? ((cl - hi52) / hi52) * 100
          : null;

      let prevClose: number | null = null;
      let gapPct: number | null = null;
      if (allowGap) {
        if (Number.isFinite(cl) && Number.isFinite(chgAbs)) {
          prevClose = cl - chgAbs;
        } else if (Number.isFinite(cl) && Number.isFinite(chg) && chg !== -100) {
          prevClose = cl / (1 + chg / 100);
        }
        const rawGap = r.gap != null ? Number(r.gap) : NaN;
        if (Number.isFinite(rawGap)) {
          gapPct = rawGap;
        } else if (Number.isFinite(op) && prevClose != null && prevClose > 0) {
          gapPct = ((op - prevClose) / prevClose) * 100;
        }
      }

      return {
        ...r,
        _weight: weight,
        _range52: range52,
        _dayRange: dayRange,
        _distHi52: distHi52,
        _prevClose: prevClose,
        _gap: gapPct,
      };
    });
  }, [rows, mcapField, mode]);

  // Global Indices & Index Futures Analytics + Spot-Futures Pairing
  const globalAnalytics = useMemo(() => {
    if (!isGlobalOrFuturesMode || !enrichedRows.length) return null;

    const byFull = new Map<string, Record<string, any>>();
    enrichedRows.forEach((r) => {
      if (r.full) byFull.set(String(r.full).toUpperCase(), r);
    });

    const isEquityRow = (r: Record<string, any>) => r.region !== 'Volatility & dollar';
    const eqRows = enrichedRows.filter(isEquityRow);
    const spotEq = eqRows.filter((r) => r._kind !== 'futures');
    const futEq = eqRows.filter((r) => r._kind === 'futures');

    const summarize = (list: Record<string, any>[]) => {
      let up = 0;
      let dn = 0;
      let sum = 0;
      let cnt = 0;
      for (const r of list) {
        const c = Number(r.change);
        if (Number.isFinite(c)) {
          cnt++;
          sum += c;
          if (c > 0) up++;
          else if (c < 0) dn++;
        }
      }
      return { count: list.length, up, dn, avgChg: cnt ? sum / cnt : null };
    };

    const overall = summarize(eqRows);
    const spotSummary = summarize(spotEq);
    const futSummary = summarize(futEq);

    const regions = ['Americas', 'Europe', 'Asia-Pacific', 'India'] as const;
    const regional = regions
      .map((reg) => {
        const regAll = eqRows.filter((r) => r.region === reg);
        const regSpot = regAll.filter((r) => r._kind !== 'futures');
        const regFut = regAll.filter((r) => r._kind === 'futures');
        return {
          region: reg,
          all: summarize(regAll),
          spot: summarize(regSpot),
          fut: summarize(regFut),
          session: getRegionSessionStatus(reg),
        };
      })
      .filter((x) => x.all.count > 0);

    const vixRow = byFull.get('CBOE:VIX') || null;
    const indiaVixRow = byFull.get('NSE:INDIAVIX') || null;
    const dxyRow = byFull.get('TVC:DXY') || byFull.get('ICEUS:DX1!') || null;

    const upRatio = eqRows.length ? overall.up / Math.max(1, overall.up + overall.dn) : 0.5;
    const vixLvl = vixRow ? Number(vixRow.close) : NaN;
    let regimeLabel = 'Mixed / Neutral';
    let regimeTone: 'bull' | 'bear' | 'neutral' = 'neutral';
    if (upRatio >= 0.65 && (!Number.isFinite(vixLvl) || vixLvl < 22)) {
      regimeLabel = 'Global Risk-On';
      regimeTone = 'bull';
    } else if (upRatio <= 0.35 || (Number.isFinite(vixLvl) && vixLvl >= 25)) {
      regimeLabel = 'Global Risk-Off';
      regimeTone = 'bear';
    }

    const sortedEqByChg = [...eqRows]
      .filter((r) => Number.isFinite(Number(r.change)))
      .sort((a, b) => Number(b.change) - Number(a.change));
    const leaders = sortedEqByChg.filter((r) => Number(r.change) > 0).slice(0, 4);
    const laggards = sortedEqByChg
      .filter((r) => Number(r.change) < 0)
      .slice(-4)
      .reverse();

    const pairedRows = GLOBAL_BENCHMARK_PAIRS.map((spec) => {
      const spotRow = spec.spot ? byFull.get(spec.spot.toUpperCase()) || null : null;
      const futRows = (spec.futures || [])
        .map((f) => byFull.get(f.toUpperCase()) || null)
        .filter((x): x is Record<string, any> => !!x);
      return { spec, spotRow, futRows };
    }).filter((p) => p.spotRow || p.futRows.length > 0);

    return {
      overall,
      spotSummary,
      futSummary,
      regional,
      vixRow,
      indiaVixRow,
      dxyRow,
      regimeLabel,
      regimeTone,
      leaders,
      laggards,
      pairedRows,
      hasBothSpotAndFut: spotEq.length > 0 && futEq.length > 0,
    };
  }, [isGlobalOrFuturesMode, enrichedRows]);

  const companionAnalytics = useMemo(() => {
    if (!companionRows.length) return null;
    const eq = companionRows.filter((r) => r._isEquityIndex);
    let up = 0;
    let dn = 0;
    let sum = 0;
    let cnt = 0;
    for (const r of eq) {
      const c = Number(r.change);
      if (Number.isFinite(c)) {
        cnt++;
        sum += c;
        if (c > 0) up++;
        else if (c < 0) dn++;
      }
    }
    const avgChg = cnt > 0 ? sum / cnt : null;
    const upRatio = cnt > 0 ? up / Math.max(1, up + dn) : 0.5;
    const vixFut =
      companionRows.find((r) => String(r.full || '').toUpperCase() === 'CBOE:VX1!') ||
      companionRows.find((r) => String(r.full || '').toUpperCase() === 'CBOE:VIX') ||
      null;
    const dxyFut =
      companionRows.find((r) => String(r.full || '').toUpperCase() === 'ICEUS:DX1!') ||
      companionRows.find((r) => String(r.full || '').toUpperCase() === 'TVC:DXY') ||
      null;
    const vixVal = vixFut ? Number(vixFut.close) : NaN;

    let sentiment = 'Mixed Cross-Market';
    let tone: 'bull' | 'bear' | 'neutral' = 'neutral';
    if (upRatio >= 0.65 && (!Number.isFinite(vixVal) || vixVal < 23)) {
      sentiment = 'Risk-On Sentiment';
      tone = 'bull';
    } else if (upRatio <= 0.35 || (Number.isFinite(vixVal) && vixVal >= 26)) {
      sentiment = 'Risk-Off Sentiment';
      tone = 'bear';
    }

    const byFull = new Map<string, Record<string, any>>();
    for (const r of companionRows) {
      const k = String(r.full || '').toUpperCase();
      if (k) byFull.set(k, r);
    }

    const pairedHeaderRows = COMPANION_HEADER_PAIRS.map((pair) => {
      const spotRow = byFull.get(pair.spot.toUpperCase()) || null;
      const futRow = pair.fut ? byFull.get(pair.fut.toUpperCase()) || null : null;
      return {
        ...pair,
        spotRow,
        futRow,
        primaryRow: spotRow || futRow,
      };
    }).filter((item) => item.spotRow || item.futRow);

    return {
      totalEq: eq.length,
      up,
      dn,
      avgChg,
      sentiment,
      tone,
      vixFut,
      dxyFut,
      pairedHeaderRows,
    };
  }, [companionRows]);

  const marketSheetTables = useMemo<PageSheetTable[]>(() => {
    const numOrBlank = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) ? Number(n.toFixed(4)) : '';
    };

    // 1) Always capture EVERY global index & futures quote (companion feed + any loaded global/futures mode rows)
    const globalMap = new Map<string, { row: Record<string, any>; at: number; sourceName: string }>();
    for (const r of companionRows) {
      const full = String(r.full || r.name || '').toUpperCase();
      if (!full) continue;
      globalMap.set(full, {
        row: r,
        at: companionAt || Date.now(),
        sourceName: r._kind === 'futures' ? 'Global Futures Strip' : 'Global Spot Strip',
      });
    }
    for (const batch of fetchedBatchesRef.current.values()) {
      for (const r of batch.rows) {
        const isGlobal =
          batch.label.startsWith('Global indices') ||
          batch.label.startsWith('Index futures') ||
          r._kind === 'futures' ||
          Boolean(r.region);
        if (!isGlobal) continue;
        const full = String(r.full || r.name || '').toUpperCase();
        if (!full) continue;
        const prev = globalMap.get(full);
        if (!prev || batch.at >= prev.at) {
          globalMap.set(full, { row: r, at: batch.at, sourceName: batch.label });
        }
      }
    }

    const globalRows: (string | number)[][] = [...globalMap.values()].map(
      ({ row: r, at, sourceName }) => [
        String(r.full || ''),
        String(r.name || ''),
        String(r._label || r.description || ''),
        String(r._kindLabel || (r._kind === 'futures' ? 'Futures' : 'Spot')),
        String(r.region || ''),
        sourceName,
        numOrBlank(r.close),
        numOrBlank(r.open),
        numOrBlank(r.high),
        numOrBlank(r.low),
        numOrBlank(r.change),
        numOrBlank(r.change_abs),
        numOrBlank(r.gap ?? r._gap),
        numOrBlank(r.volume),
        numOrBlank(r['Perf.W']),
        numOrBlank(r['Perf.1M']),
        numOrBlank(r['Perf.3M']),
        numOrBlank(r['Perf.YTD']),
        numOrBlank(r['Perf.Y']),
        numOrBlank(r.price_52_week_high),
        numOrBlank(r.price_52_week_low),
        numOrBlank(r.RSI),
        String(r.currency || ''),
        new Date(at).toISOString(),
      ]
    );

    // 2) Capture EVERY fetched index / stock list / crypto / forex / commodity batch cached in this session
    const allListRows: (string | number)[][] = [];
    const seenListKeys = new Set<string>();
    const batches = [...fetchedBatchesRef.current.values()].sort((a, b) => b.at - a.at);
    for (const batch of batches) {
      const fetchedIso = new Date(batch.at).toISOString();
      for (const r of batch.rows) {
        const full = String(r.full || r.name || '');
        const dedupKey = `${batch.label}|${full}`;
        if (seenListKeys.has(dedupKey)) continue;
        seenListKeys.add(dedupKey);
        allListRows.push([
          batch.label,
          full,
          String(r.name || ''),
          String(r.description || ''),
          String(r.sector || r.region || ''),
          String(r._kindLabel || ''),
          numOrBlank(r.close),
          numOrBlank(r.change),
          numOrBlank(r.gap ?? r._gap),
          numOrBlank(r.open),
          numOrBlank(r.high),
          numOrBlank(r.low),
          numOrBlank(r.volume),
          numOrBlank(r.market_cap_basic ?? r.market_cap_calc),
          numOrBlank(r.price_earnings_ttm),
          numOrBlank(r.RSI),
          numOrBlank(r['Perf.W']),
          numOrBlank(r['Perf.1M']),
          numOrBlank(r['Perf.YTD']),
          numOrBlank(r.price_52_week_high),
          numOrBlank(r.price_52_week_low),
          String(r.currency || ''),
          fetchedIso,
        ]);
        if (allListRows.length >= 2500) break;
      }
      if (allListRows.length >= 2500) break;
    }

    if (allListRows.length === 0 && enrichedRows.length > 0) {
      const nowIso = new Date().toISOString();
      for (const r of enrichedRows.slice(0, 1500)) {
        allListRows.push([
          curSpec.name,
          String(r.full || r.name || ''),
          String(r.name || ''),
          String(r.description || ''),
          String(r.sector || r.region || ''),
          String(r._kindLabel || ''),
          numOrBlank(r.close),
          numOrBlank(r.change),
          numOrBlank(r._gap ?? r.gap),
          numOrBlank(r.open),
          numOrBlank(r.high),
          numOrBlank(r.low),
          numOrBlank(r.volume),
          numOrBlank(r[mcapField]),
          numOrBlank(r.price_earnings_ttm),
          numOrBlank(r.RSI),
          numOrBlank(r['Perf.W']),
          numOrBlank(r['Perf.1M']),
          numOrBlank(r['Perf.YTD']),
          numOrBlank(r.price_52_week_high),
          numOrBlank(r.price_52_week_low),
          String(r.currency || ''),
          nowIso,
        ]);
      }
    }

    return [
      {
        tabName: 'Market - Global & Futures',
        description: 'All global spot indices and index futures fetched in Market Scanner',
        headers: [
          'FullTicker',
          'Symbol',
          'Benchmark',
          'Type',
          'Region',
          'SourceList',
          'Close',
          'Open',
          'High',
          'Low',
          'ChangePct',
          'ChangeAbs',
          'GapPct',
          'Volume',
          'PerfW',
          'Perf1M',
          'Perf3M',
          'PerfYTD',
          'Perf1Y',
          'High52W',
          'Low52W',
          'RSI',
          'Currency',
          'FetchedAt_ISO',
        ],
        rows: globalRows,
      },
      {
        tabName: 'Market - Indices & Lists',
        description: 'Every fetched index, constituent list, sector, crypto, or commodity table',
        headers: [
          'IndexOrList',
          'FullTicker',
          'Symbol',
          'Name',
          'SectorOrRegion',
          'Type',
          'Close',
          'ChangePct',
          'GapPct',
          'Open',
          'High',
          'Low',
          'Volume',
          'MarketCap',
          'PE',
          'RSI',
          'PerfW',
          'Perf1M',
          'PerfYTD',
          'High52W',
          'Low52W',
          'Currency',
          'FetchedAt_ISO',
        ],
        rows: allListRows,
      },
    ];
  }, [companionRows, companionAt, enrichedRows, curSpec.name, mcapField, fetchedVersion]);

  usePublishPageSheet('tvMarket', marketSheetTables);

  // Index Constituent Analytics (Market Cap, Weighted Chg, Gap, Breadth, Leaders, Sectors)
  const analytics = useMemo(() => {
    if (!enrichedRows.length) return null;
    const allowGap = mode !== 'Crypto';
    let totalMcap = 0;
    let capWeightedChgSum = 0;
    let eqChgSum = 0;
    let eqChgCnt = 0;
    let capWeightedGapSum = 0;
    let gapMcapTotal = 0;
    let eqGapSum = 0;
    let eqGapCnt = 0;
    let gapUp = 0;
    let gapDn = 0;
    let adv = 0;
    let dec = 0;
    let flat = 0;
    const pes: number[] = [];

    for (const r of enrichedRows) {
      const chg = Number(r.change);
      const gap = allowGap && r._gap != null ? Number(r._gap) : NaN;
      const mcap = Number(r[mcapField]);
      const pe = Number(r.price_earnings_ttm);
      if (Number.isFinite(chg)) {
        eqChgSum += chg;
        eqChgCnt++;
        if (chg > 0) adv++;
        else if (chg < 0) dec++;
        else flat++;
      }
      if (Number.isFinite(gap)) {
        eqGapSum += gap;
        eqGapCnt++;
        if (gap > 0.05) gapUp++;
        else if (gap < -0.05) gapDn++;
      }
      if (Number.isFinite(mcap) && mcap > 0) {
        totalMcap += mcap;
        if (Number.isFinite(chg)) capWeightedChgSum += mcap * chg;
        if (Number.isFinite(gap)) {
          capWeightedGapSum += mcap * gap;
          gapMcapTotal += mcap;
        }
      }
      if (Number.isFinite(pe) && pe > 0 && pe < 500) pes.push(pe);
    }

    pes.sort((a, b) => a - b);
    const medianPe = pes.length ? pes[Math.floor(pes.length / 2)] : null;
    const eqAvgChg = eqChgCnt > 0 ? eqChgSum / eqChgCnt : null;
    const capWeightedChg = totalMcap > 0 ? capWeightedChgSum / totalMcap : null;
    const eqAvgGap = eqGapCnt > 0 ? eqGapSum / eqGapCnt : null;
    const capWeightedGap = gapMcapTotal > 0 ? capWeightedGapSum / gapMcapTotal : null;
    const breadthPct = eqChgCnt > 0 ? (adv / eqChgCnt) * 100 : 50;

    const byChg = [...enrichedRows]
      .filter((r) => Number.isFinite(Number(r.change)))
      .sort((a, b) => Number(b.change) - Number(a.change));
    const gainers = byChg.filter((r) => Number(r.change) > 0).slice(0, 5);
    const losers = byChg
      .filter((r) => Number(r.change) < 0)
      .slice(-5)
      .reverse();
    const heavyweights = [...enrichedRows]
      .filter((r) => Number(r[mcapField]) > 0)
      .sort((a, b) => Number(b[mcapField]) - Number(a[mcapField]))
      .slice(0, 5);

    const sectorMap = new Map<
      string,
      {
        sector: string;
        count: number;
        totalMcap: number;
        weightedChgSum: number;
        eqChgSum: number;
        eqCnt: number;
        gapSum: number;
        gapCnt: number;
        adv: number;
        dec: number;
        m1Sum: number;
        m1Cnt: number;
        topStock: Record<string, any> | null;
      }
    >();

    for (const r of enrichedRows) {
      const sec = String(r.sector || 'Unclassified').trim() || 'Unclassified';
      const entry = sectorMap.get(sec) || {
        sector: sec,
        count: 0,
        totalMcap: 0,
        weightedChgSum: 0,
        eqChgSum: 0,
        eqCnt: 0,
        gapSum: 0,
        gapCnt: 0,
        adv: 0,
        dec: 0,
        m1Sum: 0,
        m1Cnt: 0,
        topStock: null,
      };
      entry.count++;
      const mcap = Number(r[mcapField]);
      const chg = Number(r.change);
      const gap = allowGap && r._gap != null ? Number(r._gap) : NaN;
      const m1 = Number(r['Perf.1M']);
      if (Number.isFinite(mcap) && mcap > 0) {
        entry.totalMcap += mcap;
        if (Number.isFinite(chg)) entry.weightedChgSum += mcap * chg;
        if (!entry.topStock || mcap > Number(entry.topStock[mcapField] || 0)) {
          entry.topStock = r;
        }
      } else if (!entry.topStock) {
        entry.topStock = r;
      }
      if (Number.isFinite(chg)) {
        entry.eqChgSum += chg;
        entry.eqCnt++;
        if (chg > 0) entry.adv++;
        else if (chg < 0) entry.dec++;
      }
      if (Number.isFinite(gap)) {
        entry.gapSum += gap;
        entry.gapCnt++;
      }
      if (Number.isFinite(m1)) {
        entry.m1Sum += m1;
        entry.m1Cnt++;
      }
      sectorMap.set(sec, entry);
    }

    const sectors = [...sectorMap.values()]
      .map((s) => ({
        sector: s.sector,
        count: s.count,
        totalMcap: s.totalMcap,
        weightPct: totalMcap > 0 ? (s.totalMcap / totalMcap) * 100 : 0,
        capChgPct: s.totalMcap > 0 ? s.weightedChgSum / s.totalMcap : s.eqCnt > 0 ? s.eqChgSum / s.eqCnt : null,
        eqChgPct: s.eqCnt > 0 ? s.eqChgSum / s.eqCnt : null,
        avgGapPct: s.gapCnt > 0 ? s.gapSum / s.gapCnt : null,
        avg1MPct: s.m1Cnt > 0 ? s.m1Sum / s.m1Cnt : null,
        adv: s.adv,
        dec: s.dec,
        topStock: s.topStock,
      }))
      .sort((a, b) => b.totalMcap - a.totalMcap || b.count - a.count);

    return {
      count: enrichedRows.length,
      totalMcap,
      capWeightedChg,
      eqAvgChg,
      capWeightedGap,
      eqAvgGap,
      gapUp,
      gapDn,
      medianPe,
      adv,
      dec,
      flat,
      breadthPct,
      gainers,
      losers,
      heavyweights,
      sectors,
      currency: String(enrichedRows[0]?.currency || ''),
    };
  }, [enrichedRows, mcapField, mode]);

  const sectorOptions = useMemo(() => {
    if (!analytics) return [];
    return analytics.sectors.map((s) => ({ name: s.sector, count: s.count }));
  }, [analytics]);

  const sortedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = enrichedRows.filter((r) => {
      if (sectorFilter !== 'all' && mode === 'Stock indices') {
        const sec = String(r.sector || 'Unclassified').trim() || 'Unclassified';
        if (sec !== sectorFilter) return false;
      }
      if (isGlobalOrFuturesMode && regionFilter !== 'all') {
        if (String(r.region || '') !== regionFilter) return false;
      }
      if (mode === 'Global indices & futures' && globalTypeFilter !== 'all') {
        if (r._kind !== globalTypeFilter) return false;
      }
      if (directionFilter === 'gainers' && !(Number(r.change) > 0)) return false;
      if (directionFilter === 'losers' && !(Number(r.change) < 0)) return false;
      if (directionFilter === 'gap_up' && !(r._gap != null && Number(r._gap) > 0)) return false;
      if (directionFilter === 'gap_dn' && !(r._gap != null && Number(r._gap) < 0)) return false;
      if (q) {
        const hay = `${r.name || ''} ${r.description || ''} ${r.sector || ''} ${r.region || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      const x = a[sortKey];
      const y = b[sortKey];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sortDir;
    });
  }, [
    enrichedRows,
    search,
    sectorFilter,
    regionFilter,
    globalTypeFilter,
    directionFilter,
    mode,
    isGlobalOrFuturesMode,
    sortKey,
    sortDir,
  ]);

  const resolveSelectedTarget = useCallback(
    (row: Record<string, any>) => resolveTvRowTarget(row, mode, country),
    [mode, country]
  );

  const exportCsv = () => {
    const head = ['symbol', ...activeCols.map((c) => c.label), 'currency'];
    const lines = [head.join(',')].concat(
      sortedRows.map((r) =>
        [
          r.full,
          ...activeCols.map((c) => {
            const val = r[c.key];
            return typeof val === 'number' &&
              (c.key === '_weight' ||
                c.key === '_range52' ||
                c.key === '_dayRange' ||
                c.key === '_gap')
              ? val.toFixed(2)
              : val;
          }),
          r.currency,
        ]
          .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
          .join(',')
      )
    );
    const fname = (curSpec.name.replace(/\W+/g, '-') || 'export') + '.csv';
    downloadLocal(fname, lines.join('\r\n'), 'text/csv');
  };

  const indexList =
    mode === 'Stock indices'
      ? STOCKS[country].idx.map((x) => x[0])
      : mode === 'Global indices & futures'
        ? RAW_MARKETS['Global indices'].lists.map((x) => x[0])
        : RAW_MARKETS[mode].lists.map((x) => x[0]);

  return (
    <div className="space-y-4">
      {/* Scanner Controls */}
      <section className="td-card p-4 space-y-3">
        {((mode === 'Stock indices' && hasMarketCapData) ||
          (isGlobalOrFuturesMode && rows.length > 0)) && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--line)]">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              View Mode
            </span>
            <div className="flex items-center gap-2">
              {mode === 'Stock indices' && hasMarketCapData && (
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setDisplayMode('table')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                      displayMode === 'table'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>Table</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayMode('sectors')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                      displayMode === 'sectors'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>Sectors</span>
                  </button>
                </div>
              )}

              {isGlobalOrFuturesMode && rows.length > 0 && (
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
                  {mode === 'Global indices & futures' && (
                    <button
                      type="button"
                      onClick={() => setDisplayMode('matrix')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                        displayMode === 'matrix'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>Spot vs Futures</span>
                    </button>
                  )}
                  {(mode === 'Global indices' || mode === 'Index futures') && (
                    <button
                      type="button"
                      onClick={() => setDisplayMode('grid')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                        displayMode === 'grid'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>Benchmark Grid</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDisplayMode('table')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                      displayMode === 'table'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>Comparison Table</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayMode('pulse')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                      displayMode === 'pulse'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5" />
                    <span>Regional Pulse</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Filter & Source Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={mode}
              onChange={(e) => handleModeChange(e.target.value)}
              aria-label="Market type"
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            >
              {['Stock indices', 'Global indices & futures', ...Object.keys(RAW_MARKETS)].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            {mode === 'Stock indices' && (
              <select
                value={country}
                onChange={(e) => handleCountryChange(e.target.value)}
                aria-label="Country"
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              >
                {Object.keys(STOCKS).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}

            <select
              value={idxPos}
              onChange={(e) => handleIndexChange(Number(e.target.value))}
              aria-label="Index or list"
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            >
              {indexList.map((label, i) => (
                <option key={label} value={i}>
                  {label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => runLoad(true)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Load</span>
            </button>

            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isGlobalOrFuturesMode
                  ? 'Filter index, futures, region…'
                  : 'Filter ticker, company, sector…'
              }
              className="w-44 sm:w-52 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
            />

            {mode === 'Stock indices' && sectorOptions.length > 1 && (
              <select
                value={sectorFilter}
                onChange={(e) => setSectorFilter(e.target.value)}
                aria-label="Filter by sector"
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 max-w-[180px]"
              >
                <option value="all">All sectors ({rows.length})</option>
                {sectorOptions.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name} ({s.count})
                  </option>
                ))}
              </select>
            )}

            {mode === 'Stock indices' && sectorFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setSectorFilter('all')}
                className="px-2 py-1 text-xs font-semibold rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25 hover:bg-amber-500/20 cursor-pointer whitespace-nowrap"
                title="Clear sector filter and view whole index"
              >
                Show Whole (Clear Filter) ×
              </button>
            )}

            {isGlobalOrFuturesMode && (
              <select
                value={regionFilter}
                onChange={(e) => setRegionFilter(e.target.value)}
                aria-label="Filter region"
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
              >
                <option value="all">All regions</option>
                {['Americas', 'Europe', 'Asia-Pacific', 'India', 'Volatility & dollar'].map((reg) => (
                  <option key={reg} value={reg}>
                    {reg}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={exportCsv}
              disabled={!rows.length}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>

            <button
              type="button"
              onClick={onToggleAlertsOpen}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                alertsOpen
                  ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-50/40 dark:bg-blue-950/30'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Alerts ({macroSignals.length})</span>
            </button>
          </div>

          <details className="text-xs text-slate-500 dark:text-slate-400">
            <summary className="cursor-pointer select-none hover:text-slate-800 dark:hover:text-slate-200">
              Advanced
            </summary>
            <div className="mt-2 grid grid-cols-1 md:grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 w-full">
              <label className="space-y-1 block">
                <span className="block text-[11px]">
                  {mode === 'Stock indices' ? 'Index code' : 'Tickers / sort field'}
                </span>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  spellCheck={false}
                  className="w-full px-2 py-1 font-mono rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </label>
              <label className="space-y-1 block">
                <span className="block text-[11px]">Scanner path</span>
                <input
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  spellCheck={false}
                  className="w-full px-2 py-1 font-mono rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </label>
              <label className="space-y-1 block">
                <span className="block text-[11px]">Proxy prefix (optional CORS fallback)</span>
                <input
                  value={proxy}
                  onChange={(e) => setProxy(e.target.value)}
                  placeholder="https://your-proxy.example/?url="
                  spellCheck={false}
                  className="w-full px-2 py-1 font-mono rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900"
                />
              </label>
            </div>
          </details>
        </div>

        {/* Macro Radar Alerts Panel */}
        {alertsOpen && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                Macro Radar · Cross-Market Alerts{' '}
                <span className="font-mono font-normal text-slate-400">
                  {snapshotError
                    ? `(${snapshotError})`
                    : snapshotAt
                      ? `(${snapshotStale ? 'stale · ' : ''}${istStamp(snapshotAt)})`
                      : '(waiting for snapshot)'}
                </span>
              </span>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={alertSound}
                  onChange={(e) => onToggleAlertSound(e.target.checked)}
                />
                <span>Sound beep on new alert</span>
              </label>
            </div>
            {macroSignals.length ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {[...macroSignals]
                  .sort((a, b) => (b.atMs || 0) - (a.atMs || 0))
                  .map((sig, i) => (
                  <div
                    key={`${sig.title}-${i}`}
                    className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                  >
                    <div
                      className={`font-mono text-[11px] font-bold ${
                        sig.kind === 'opportunity'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : sig.kind === 'warning'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {sig.title}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                      {sig.detail}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-slate-500">No threshold breakouts or macro warnings active.</div>
            )}
          </div>
        )}

        <div className={`text-xs font-mono ${statusErr ? 'text-rose-500' : 'text-slate-400'}`}>
          {status}
        </div>
      </section>

      {/* ALWAYS-PRESENT GLOBAL INDICES & GLOBAL FUTURES HEADER TABLE */}
      <section
        aria-label="Global indices and global futures header table"
        className="td-card overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--line)]">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                Global Indices &amp; Global Futures
              </h2>
              {companionAnalytics && (
                <span
                  className={`font-mono text-xs font-bold tabular-nums ${
                    companionAnalytics.tone === 'bull'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : companionAnalytics.tone === 'bear'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {companionAnalytics.sentiment}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 font-mono tabular-nums">
              {companionAnalytics ? (
                <>
                  <span>
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      {companionAnalytics.up} Up
                    </strong>{' '}
                    / <strong className="text-rose-600 dark:text-rose-400">{companionAnalytics.dn} Dn</strong>
                  </span>
                  {companionAnalytics.avgChg != null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        Avg{' '}
                        <strong
                          className={
                            companionAnalytics.avgChg >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }
                        >
                          {companionAnalytics.avgChg >= 0 ? '+' : ''}
                          {companionAnalytics.avgChg.toFixed(2)}%
                        </strong>
                      </span>
                    </>
                  )}
                  {companionAnalytics.vixFut && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        VIX{' '}
                        <AnimatedPrice
                          value={companionAnalytics.vixFut.close}
                          symbolKey="companion-vix"
                        />{' '}
                        ({Number(companionAnalytics.vixFut.change) >= 0 ? '+' : ''}
                        {fmtNum(companionAnalytics.vixFut.change)}%)
                      </span>
                    </>
                  )}
                  {companionAnalytics.dxyFut && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span title="Dollar falling = Green tailwind for Rupee, Gold & Crypto">
                        DXY{' '}
                        <AnimatedPrice
                          value={companionAnalytics.dxyFut.close}
                          symbolKey="companion-dxy"
                        />{' '}
                        <span
                          className={
                            Number(companionAnalytics.dxyFut.change) < 0
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : Number(companionAnalytics.dxyFut.change) > 0
                                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                : ''
                          }
                        >
                          ({Number(companionAnalytics.dxyFut.change) >= 0 ? '+' : ''}
                          {fmtNum(companionAnalytics.dxyFut.change)}%)
                        </span>
                      </span>
                    </>
                  )}
                  {companionAt > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Updated {istStamp(companionAt)}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="text-blue-600 dark:text-blue-400">
                    Click any index row for constituents
                  </span>
                </>
              ) : (
                <span>
                  {companionLoading
                    ? 'Fetching Nifty, S&P 500, Nasdaq, DAX, Nikkei spot indices & global futures…'
                    : 'Global spot indices & overnight index futures'}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={openGlobalMatrix}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="w-3 h-3" />
              <span>Spot Matrix</span>
            </button>

            <button
              type="button"
              onClick={() => loadCompanionGlobal(true)}
              disabled={companionLoading}
              title="Refresh global indices & futures"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3 h-3 ${companionLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={() => setCompanionCollapsed((c) => !c)}
              title={companionCollapsed ? 'Expand global indices & futures' : 'Collapse global indices & futures'}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              {companionCollapsed ? (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>Show</span>
                </>
              ) : (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Hide</span>
                </>
              )}
            </button>
          </div>
        </div>

        {!companionCollapsed && (
          <>
            {companionError && !companionRows.length ? (
              <div className="m-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20 px-3 py-2.5 text-xs">
                <span className="text-rose-700 dark:text-rose-300 font-mono">
                  Failed to load global indices &amp; futures: {companionError}
                </span>
                <button
                  type="button"
                  onClick={() => loadCompanionGlobal(true)}
                  className="px-3 py-1 rounded-md bg-rose-600 text-white font-semibold hover:bg-rose-700 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Retry
                </button>
              </div>
            ) : companionLoading && !companionRows.length ? (
              <div className="p-3 space-y-1.5">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-8 rounded bg-slate-100 dark:bg-slate-900/70 animate-pulse"
                  />
                ))}
              </div>
            ) : companionAnalytics && companionAnalytics.pairedHeaderRows.length > 0 ? (
              <div className="max-h-[296px] overflow-auto">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-900/95 border-b border-[var(--line)] text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="py-2 px-3 text-left font-semibold whitespace-nowrap">Benchmark</th>
                      <th className="py-2 px-3 text-right font-semibold whitespace-nowrap">Spot Index</th>
                      <th className="py-2 px-3 text-right font-semibold whitespace-nowrap">Spot 1D %</th>
                      <th className="py-2 px-3 text-right font-semibold whitespace-nowrap">Spot Gap</th>
                      <th className="py-2 px-3 text-right font-semibold whitespace-nowrap">Futures</th>
                      <th className="py-2 px-3 text-right font-semibold whitespace-nowrap">Fut 1D %</th>
                      <th className="py-2 px-3 text-right font-semibold whitespace-nowrap">1W %</th>
                      <th className="py-2 px-3 text-right font-semibold whitespace-nowrap">RSI</th>
                      <th className="py-2 px-3 text-center font-semibold whitespace-nowrap">Watch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)] font-mono tabular-nums">
                    {companionAnalytics.pairedHeaderRows.map((pair) => {
                      const spotRow = pair.spotRow;
                      const futRow = pair.futRow;
                      const primary = pair.primaryRow;

                      const spotChg = spotRow?.change != null ? Number(spotRow.change) : NaN;
                      const hasSpotChg = Number.isFinite(spotChg);
                      const spotGap = spotRow?.gap != null ? Number(spotRow.gap) : NaN;
                      const hasSpotGap = Number.isFinite(spotGap);
                      const futChg = futRow?.change != null ? Number(futRow.change) : NaN;
                      const hasFutChg = Number.isFinite(futChg);

                      const spotColor = !hasSpotChg
                        ? 'text-slate-400'
                        : pair.isVix
                          ? spotChg > 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                          : spotChg >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400';

                      const spotGapColor = !hasSpotGap
                        ? 'text-slate-400'
                        : pair.isVix
                          ? spotGap > 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                          : spotGap >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400';

                      const futColor = !hasFutChg
                        ? 'text-slate-400'
                        : pair.isVix
                          ? futChg > 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                          : futChg >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400';

                      const spotTarget = TV_SYMBOL_TO_YAHOO[pair.spot.toUpperCase()] || null;
                      const futTarget = pair.fut
                        ? TV_SYMBOL_TO_YAHOO[pair.fut.toUpperCase()] || null
                        : null;
                      const watchTarget = spotTarget || futTarget;

                      const isPinned = watchTarget
                        ? watchlist.some(
                            (w) =>
                              w.source === watchTarget.src &&
                              w.symbol.toUpperCase() === watchTarget.sym.toUpperCase()
                          )
                        : false;

                      const weekPerf = primary?.['Perf.W'] != null ? Number(primary['Perf.W']) : NaN;
                      const hasWeek = Number.isFinite(weekPerf);
                      const weekColor = !hasWeek
                        ? 'text-slate-400'
                        : pair.isVix
                          ? weekPerf > 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                          : weekPerf >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400';

                      const rsiVal = primary?.RSI != null ? Number(primary.RSI) : NaN;
                      const constituentSpec =
                        resolveIndexConstituentSpec(pair.spot) ||
                        resolveIndexConstituentSpec(pair.fut);
                      const isActiveConstituent =
                        mode === 'Stock indices' &&
                        constituentSpec != null &&
                        code === constituentSpec.code;

                      return (
                        <tr
                          key={pair.id}
                          onClick={() => {
                            if (constituentSpec) {
                              openIndexConstituents(pair.spot, pair.label);
                            } else if (watchTarget && onSelectSymbol) {
                              onSelectSymbol(watchTarget.sym, watchTarget.src);
                            }
                          }}
                          title={
                            constituentSpec
                              ? `Click row to fetch ${constituentSpec.name} constituents`
                              : watchTarget
                                ? `Open ${pair.label} chart`
                                : undefined
                          }
                          className={`group transition-colors ${
                            constituentSpec || (watchTarget && onSelectSymbol) ? 'cursor-pointer' : ''
                          } ${
                            isActiveConstituent
                              ? 'bg-blue-50/80 dark:bg-blue-950/35'
                              : 'hover:bg-slate-50/90 dark:hover:bg-slate-900/60'
                          }`}
                        >
                          <td className="py-1.5 px-3 font-sans whitespace-nowrap">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono text-[10px] font-bold text-slate-400 w-7 shrink-0">
                                {pair.regionTag}
                              </span>
                              <span
                                className={`font-semibold truncate text-left ${
                                  isActiveConstituent
                                    ? 'text-blue-600 dark:text-blue-400'
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                              >
                                {pair.label}
                              </span>
                              {constituentSpec && (
                                <span
                                  className={`font-mono text-[10px] transition-opacity ${
                                    isActiveConstituent
                                      ? 'text-blue-600 dark:text-blue-400 opacity-100 font-semibold'
                                      : 'text-slate-400 opacity-0 group-hover:opacity-100'
                                  }`}
                                >
                                  · {isActiveConstituent ? 'Active' : 'Constituents →'}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="py-1.5 px-3 text-right whitespace-nowrap">
                            {spotRow ? (
                              <AnimatedPrice
                                value={spotRow.close}
                                symbolKey={`comp-spot-${pair.id}`}
                                title={`Spot: ${pair.spot}`}
                                className="font-bold text-slate-900 dark:text-slate-100"
                              />
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          <td className={`py-1.5 px-3 text-right font-bold whitespace-nowrap ${spotColor}`}>
                            {hasSpotChg ? (
                              <>
                                <span aria-hidden="true">{spotChg >= 0 ? '▲' : '▼'}</span>{' '}
                                {spotChg >= 0 ? '+' : ''}
                                {spotChg.toFixed(2)}%
                              </>
                            ) : (
                              '—'
                            )}
                          </td>

                          <td
                            title={
                              spotRow?.open != null
                                ? `Open ${fmtNum(spotRow.open)}`
                                : undefined
                            }
                            className={`py-1.5 px-3 text-right font-semibold whitespace-nowrap ${spotGapColor}`}
                          >
                            {hasSpotGap ? `${spotGap >= 0 ? '+' : ''}${spotGap.toFixed(2)}%` : '—'}
                          </td>

                          <td className="py-1.5 px-3 text-right whitespace-nowrap">
                            {futRow ? (
                              <AnimatedPrice
                                value={futRow.close}
                                symbolKey={`comp-fut-${pair.id}`}
                                title={`Futures: ${pair.fut}`}
                                className="font-bold text-slate-800 dark:text-slate-200"
                              />
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          <td className={`py-1.5 px-3 text-right font-bold whitespace-nowrap ${futColor}`}>
                            {hasFutChg ? (
                              <>
                                <span aria-hidden="true">{futChg >= 0 ? '▲' : '▼'}</span>{' '}
                                {futChg >= 0 ? '+' : ''}
                                {futChg.toFixed(2)}%
                              </>
                            ) : (
                              '—'
                            )}
                          </td>

                          <td className={`py-1.5 px-3 text-right font-semibold whitespace-nowrap ${weekColor}`}>
                            {hasWeek ? `${weekPerf >= 0 ? '+' : ''}${weekPerf.toFixed(1)}%` : '—'}
                          </td>

                          <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {Number.isFinite(rsiVal) ? rsiVal.toFixed(0) : '—'}
                          </td>

                          <td
                            className="py-1.5 px-3 text-center whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center justify-center gap-1">
                              {watchTarget && onSelectSymbol && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectSymbol(watchTarget.sym, watchTarget.src);
                                  }}
                                  title={`Open ${pair.label} chart (${watchTarget.sym})`}
                                  className="p-1 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer inline-flex items-center justify-center"
                                >
                                  <TrendingUp className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {watchTarget ? (
                                <button
                                  type="button"
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    if (isPinned) {
                                      onToast?.(`${watchTarget.sym} is already on your watchlist.`);
                                      return;
                                    }
                                    await addWatchlistItem({
                                      symbol: watchTarget.sym,
                                      source: watchTarget.src,
                                      label: pair.label,
                                    });
                                    onToast?.(`Added ${watchTarget.sym} to Watchlist.`);
                                  }}
                                  title={
                                    isPinned
                                      ? 'On Watchlist'
                                      : `Pin ${watchTarget.sym} to Watchlist`
                                  }
                                  className={`p-1 rounded cursor-pointer inline-flex items-center justify-center ${
                                    isPinned
                                      ? 'text-amber-500'
                                      : 'text-slate-400 hover:text-amber-500'
                                  }`}
                                >
                                  <Star className="w-3.5 h-3.5" fill={isPinned ? 'currentColor' : 'none'} />
                                </button>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-4 text-center text-xs text-slate-400">
                No global indices or futures loaded yet.
              </div>
            )}
          </>
        )}
      </section>

      {/* CRYPTO MARKET SENTIMENT (FEAR & GREED INDEX) */}
      <MarketSentimentCard />

      {/* GLOBAL INDICES & FUTURES MACRO PULSE SUMMARY */}
      {isGlobalOrFuturesMode && globalAnalytics && (
        <section className="td-card p-4 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 font-mono tabular-nums">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Global Risk Regime</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  globalAnalytics.regimeTone === 'bull'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : globalAnalytics.regimeTone === 'bear'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {globalAnalytics.regimeLabel}
              </div>
              <div className="text-[11px] text-slate-400">
                {globalAnalytics.overall.up} Up · {globalAnalytics.overall.dn} Dn
              </div>
            </div>

            {globalAnalytics.spotSummary.count > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
                <div className="font-sans text-[11px] text-slate-500">Spot Benchmarks</div>
                <div
                  className={`text-sm font-bold mt-0.5 ${
                    (globalAnalytics.spotSummary.avgChg ?? 0) >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {globalAnalytics.spotSummary.avgChg != null
                    ? `${globalAnalytics.spotSummary.avgChg >= 0 ? '+' : ''}${globalAnalytics.spotSummary.avgChg.toFixed(2)}%`
                    : '—'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {globalAnalytics.spotSummary.up}/{globalAnalytics.spotSummary.count} positive
                </div>
              </div>
            )}

            {globalAnalytics.futSummary.count > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
                <div className="font-sans text-[11px] text-slate-500">Index Futures Tone</div>
                <div
                  className={`text-sm font-bold mt-0.5 ${
                    (globalAnalytics.futSummary.avgChg ?? 0) >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {globalAnalytics.futSummary.avgChg != null
                    ? `${globalAnalytics.futSummary.avgChg >= 0 ? '+' : ''}${globalAnalytics.futSummary.avgChg.toFixed(2)}%`
                    : '—'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {globalAnalytics.futSummary.up}/{globalAnalytics.futSummary.count} positive
                </div>
              </div>
            )}

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
              <div className="font-sans text-[11px] text-slate-500">CBOE VIX / India VIX</div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {globalAnalytics.vixRow ? fmtNum(globalAnalytics.vixRow.close) : '—'}
                {globalAnalytics.indiaVixRow && (
                  <span className="text-xs font-normal text-slate-400 ml-1.5">
                    / {fmtNum(globalAnalytics.indiaVixRow.close)}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-400">
                {globalAnalytics.vixRow
                  ? `US VIX ${Number(globalAnalytics.vixRow.change) >= 0 ? '+' : ''}${fmtNum(globalAnalytics.vixRow.change)}%`
                  : 'Volatility anchor'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Dollar Index (DXY)</div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {globalAnalytics.dxyRow ? fmtNum(globalAnalytics.dxyRow.close, 3) : '—'}
              </div>
              <div
                className={`text-[11px] ${
                  globalAnalytics.dxyRow && Number(globalAnalytics.dxyRow.change) >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {globalAnalytics.dxyRow
                  ? `${Number(globalAnalytics.dxyRow.change) >= 0 ? '+' : ''}${fmtNum(globalAnalytics.dxyRow.change)}%`
                  : 'FX macro anchor'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Quick Filter</div>
              <div className="flex gap-1 mt-1">
                {(['all', 'gainers', 'losers'] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => setDirectionFilter(dir)}
                    className={`flex-1 py-1 rounded text-[10px] font-sans font-semibold capitalize cursor-pointer ${
                      directionFilter === dir
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {dir}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Clickable Regional Scoreboard */}
          {globalAnalytics.regional.length > 1 && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-[var(--line)]">
              {globalAnalytics.regional.map((reg) => {
                const isSelected = regionFilter === reg.region;
                const avg = reg.all.avgChg;
                return (
                  <button
                    key={reg.region}
                    type="button"
                    onClick={() => setRegionFilter(isSelected ? 'all' : reg.region)}
                    className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30 hover:bg-slate-100/70 dark:hover:bg-slate-900/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        {reg.region}
                      </span>
                      {reg.session && (
                        <span
                          className={`font-mono text-[10px] font-semibold ${
                            reg.session.isOpen
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {reg.session.label} · {reg.session.timeStr}
                        </span>
                      )}
                    </div>
                    <div className="flex items-baseline justify-between mt-1.5 font-mono text-xs tabular-nums">
                      <span
                        className={`font-bold ${
                          avg == null
                            ? 'text-slate-400'
                            : avg >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {avg != null ? `${avg >= 0 ? '+' : ''}${avg.toFixed(2)}% avg` : '—'}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        <span className="text-emerald-600 dark:text-emerald-400">{reg.all.up}↑</span>{' '}
                        <span className="text-rose-600 dark:text-rose-400">{reg.all.dn}↓</span>
                        {reg.fut.count > 0 && reg.fut.avgChg != null && (
                          <span className="ml-1.5 text-slate-400">
                            · Fut {reg.fut.avgChg >= 0 ? '+' : ''}
                            {reg.fut.avgChg.toFixed(2)}%
                          </span>
                        )}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* VIEW A: SPOT vs FUTURES PAIRED MATRIX (Global Indices & Futures) */}
      {mode === 'Global indices & futures' && displayMode === 'matrix' && globalAnalytics && (
        <section className="space-y-4">
          {(['Americas', 'Europe', 'Asia-Pacific', 'India', 'Volatility & dollar'] as const)
            .filter((reg) => regionFilter === 'all' || regionFilter === reg)
            .map((reg) => {
              const items = globalAnalytics.pairedRows.filter((p) => {
                if (p.spec.region !== reg) return false;
                if (search.trim()) {
                  const q = search.trim().toLowerCase();
                  const hay = `${p.spec.label} ${p.spec.spot || ''} ${(p.spec.futures || []).join(' ')} ${reg}`.toLowerCase();
                  if (!hay.includes(q)) return false;
                }
                if (directionFilter === 'gainers') {
                  const sChg = p.spotRow ? Number(p.spotRow.change) : NaN;
                  const fChg = p.futRows[0] ? Number(p.futRows[0].change) : NaN;
                  if (!(sChg > 0 || fChg > 0)) return false;
                }
                if (directionFilter === 'losers') {
                  const sChg = p.spotRow ? Number(p.spotRow.change) : NaN;
                  const fChg = p.futRows[0] ? Number(p.futRows[0].change) : NaN;
                  if (!(sChg < 0 || fChg < 0)) return false;
                }
                return true;
              });
              if (!items.length) return null;
              const sess = getRegionSessionStatus(reg);
              return (
                <div key={reg} className="td-card p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
                    <div className="flex items-center gap-2.5">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">{reg}</h3>
                      {sess && (
                        <span
                          className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold ${
                            sess.isOpen
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          {sess.label} · {sess.timeStr}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      Present Cash Index vs Active Futures &amp; Basis Spread
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    {items.map(({ spec, spotRow, futRows }) => {
                      const primaryFut = futRows[0] || null;
                      const spotClose = spotRow ? Number(spotRow.close) : NaN;
                      const futClose = primaryFut ? Number(primaryFut.close) : NaN;
                      const basisPts =
                        Number.isFinite(spotClose) && Number.isFinite(futClose)
                          ? futClose - spotClose
                          : null;
                      const basisPct =
                        basisPts != null && spotClose > 0 ? (basisPts / spotClose) * 100 : null;
                      const spotTarget = spotRow
                        ? resolveTvRowTarget(spotRow, mode, country)
                        : spec.yahooSpot
                          ? { sym: spec.yahooSpot, src: 'yf' as SymbolSource }
                          : null;

                      return (
                        <div
                          key={spec.id}
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/35 p-3 space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                                {spec.label}
                              </div>
                              <div className="font-mono text-[11px] text-slate-400">
                                {spotRow?.full || spec.spot || '—'}
                                {futRows.length > 0 && ` ↔ ${futRows.map((f) => f.full).join(' / ')}`}
                              </div>
                            </div>
                            {basisPts != null && basisPct != null && (
                              <div className="text-right font-mono tabular-nums">
                                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                                  Fut Basis
                                </div>
                                <div
                                  className={`text-xs font-bold ${
                                    basisPct >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {basisPts >= 0 ? '+' : ''}
                                  {fmtNum(basisPts)} ({basisPct >= 0 ? '+' : ''}
                                  {basisPct.toFixed(2)}%)
                                </div>
                              </div>
                            )}
                          </div>

                          <div
                            className={`grid gap-2.5 ${
                              spotRow && futRows.length ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                            }`}
                          >
                            {/* PRESENT CASH SPOT */}
                            {spotRow && (
                              <div className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/70 p-2.5 space-y-1.5">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="font-semibold uppercase tracking-wider text-slate-500">
                                    Present · Spot
                                  </span>
                                  <div className="flex items-center gap-1">
                                    {spotTarget && onSelectSymbol && (
                                      <button
                                        type="button"
                                        onClick={() => onSelectSymbol(spotTarget.sym, spotTarget.src)}
                                        title={`Open ${spotRow.name} chart`}
                                        className="p-0.5 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                                      >
                                        <TrendingUp className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-baseline justify-between font-mono tabular-nums">
                                  <AnimatedPrice
                                    value={spotRow.close}
                                    symbolKey={`matrix-spot-${spotRow.full || spec.id}`}
                                    className="text-base font-bold text-slate-900 dark:text-slate-100"
                                  />
                                  <span
                                    className={`text-xs font-bold ${
                                      Number(spotRow.change) >= 0
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-rose-600 dark:text-rose-400'
                                    }`}
                                  >
                                    {Number(spotRow.change) >= 0 ? '+' : ''}
                                    {fmtNum(spotRow.change)}%
                                  </span>
                                </div>
                                {spotRow._dayRange != null && (
                                  <div className="space-y-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                                    <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 relative">
                                      <div
                                        className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-400 absolute top-1/2 -translate-y-1/2 -translate-x-1/2"
                                        style={{ left: `${spotRow._dayRange}%` }}
                                      />
                                    </div>
                                    <div className="flex justify-between">
                                      <span>L {fmtNum(spotRow.low)}</span>
                                      <span>H {fmtNum(spotRow.high)}</span>
                                    </div>
                                  </div>
                                )}
                                <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800/70 font-mono text-[10px] tabular-nums">
                                  <span className="text-slate-400">
                                    1W{' '}
                                    <strong
                                      className={
                                        Number(spotRow['Perf.W']) >= 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-rose-600 dark:text-rose-400'
                                      }
                                    >
                                      {spotRow['Perf.W'] != null
                                        ? `${Number(spotRow['Perf.W']) >= 0 ? '+' : ''}${fmtNum(spotRow['Perf.W'])}%`
                                        : '—'}
                                    </strong>
                                  </span>
                                  <span className="text-slate-400">
                                    1M{' '}
                                    <strong
                                      className={
                                        Number(spotRow['Perf.1M']) >= 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-rose-600 dark:text-rose-400'
                                      }
                                    >
                                      {spotRow['Perf.1M'] != null
                                        ? `${Number(spotRow['Perf.1M']) >= 0 ? '+' : ''}${fmtNum(spotRow['Perf.1M'])}%`
                                        : '—'}
                                    </strong>
                                  </span>
                                  <span className="text-slate-400">
                                    YTD{' '}
                                    <strong
                                      className={
                                        Number(spotRow['Perf.YTD']) >= 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-rose-600 dark:text-rose-400'
                                      }
                                    >
                                      {spotRow['Perf.YTD'] != null
                                        ? `${Number(spotRow['Perf.YTD']) >= 0 ? '+' : ''}${fmtNum(spotRow['Perf.YTD'])}%`
                                        : '—'}
                                    </strong>
                                  </span>
                                </div>
                              </div>
                            )}

                            {/* FUTURES CONTRACT(S) */}
                            {futRows.length > 0 && (
                              <div className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/70 p-2.5 space-y-2">
                                {futRows.map((fr, fIdx) => {
                                  const fTarget = resolveTvRowTarget(fr, mode, country);
                                  const isGift = String(fr.full || '').startsWith('NSEIX:');
                                  return (
                                    <div
                                      key={fr.full}
                                      className={
                                        fIdx > 0
                                          ? 'pt-2 border-t border-slate-100 dark:border-slate-800/70 space-y-1'
                                          : 'space-y-1.5'
                                      }
                                    >
                                      <div className="flex items-center justify-between text-[11px]">
                                        <span className="font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                                          Future · {isGift ? 'GIFT NIFTY' : fr.name}
                                        </span>
                                        {fTarget && onSelectSymbol && (
                                          <button
                                            type="button"
                                            onClick={() => onSelectSymbol(fTarget.sym, fTarget.src)}
                                            title={`Open ${fr.name} chart`}
                                            className="p-0.5 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                                          >
                                            <TrendingUp className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                      <div className="flex items-baseline justify-between font-mono tabular-nums">
                                        <AnimatedPrice
                                          value={fr.close}
                                          symbolKey={`matrix-fut-${fr.full || fr.name}`}
                                          className="text-base font-bold text-slate-900 dark:text-slate-100"
                                        />
                                        <span
                                          className={`text-xs font-bold ${
                                            Number(fr.change) >= 0
                                              ? 'text-emerald-600 dark:text-emerald-400'
                                              : 'text-rose-600 dark:text-rose-400'
                                          }`}
                                        >
                                          {Number(fr.change) >= 0 ? '+' : ''}
                                          {fmtNum(fr.change)}%
                                        </span>
                                      </div>
                                      {fIdx === 0 && fr._dayRange != null && (
                                        <div className="space-y-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                                          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 relative">
                                            <div
                                              className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-400 absolute top-1/2 -translate-y-1/2 -translate-x-1/2"
                                              style={{ left: `${fr._dayRange}%` }}
                                            />
                                          </div>
                                          <div className="flex justify-between">
                                            <span>L {fmtNum(fr.low)}</span>
                                            <span>H {fmtNum(fr.high)}</span>
                                          </div>
                                        </div>
                                      )}
                                      {fIdx === 0 && (
                                        <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800/70 font-mono text-[10px] tabular-nums">
                                          <span className="text-slate-400">
                                            1W{' '}
                                            <strong
                                              className={
                                                Number(fr['Perf.W']) >= 0
                                                  ? 'text-emerald-600 dark:text-emerald-400'
                                                  : 'text-rose-600 dark:text-rose-400'
                                              }
                                            >
                                              {fr['Perf.W'] != null
                                                ? `${Number(fr['Perf.W']) >= 0 ? '+' : ''}${fmtNum(fr['Perf.W'])}%`
                                                : '—'}
                                            </strong>
                                          </span>
                                          <span className="text-slate-400">
                                            1M{' '}
                                            <strong
                                              className={
                                                Number(fr['Perf.1M']) >= 0
                                                  ? 'text-emerald-600 dark:text-emerald-400'
                                                  : 'text-rose-600 dark:text-rose-400'
                                              }
                                            >
                                              {fr['Perf.1M'] != null
                                                ? `${Number(fr['Perf.1M']) >= 0 ? '+' : ''}${fmtNum(fr['Perf.1M'])}%`
                                                : '—'}
                                            </strong>
                                          </span>
                                          <span className="text-slate-400">
                                            RSI{' '}
                                            <strong className="text-slate-600 dark:text-slate-300">
                                              {fr.RSI != null ? fmtNum(fr.RSI, 1) : '—'}
                                            </strong>
                                          </span>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
        </section>
      )}

      {/* VIEW B: BENCHMARK CARDS GRID (Standalone Global Indices or Index Futures) */}
      {(mode === 'Global indices' || mode === 'Index futures') && displayMode === 'grid' && (
        <section className="space-y-4">
          {['Americas', 'Europe', 'Asia-Pacific', 'India', 'Volatility & dollar', '']
            .filter((reg) => regionFilter === 'all' || regionFilter === reg)
            .map((reg) => {
              const items = sortedRows.filter((r) => String(r.region || '') === reg);
              if (!items.length) return null;
              const sess = reg ? getRegionSessionStatus(reg) : null;
              return (
                <div key={reg || 'other'} className="td-card p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {reg || mode}
                      </h3>
                      {sess && (
                        <span
                          className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold ${
                            sess.isOpen ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          {sess.label} · {sess.timeStr}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {items.length} benchmarks
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {items.map((r, idx) => {
                      const target = resolveTvRowTarget(r, mode, country);
                      const chg = Number(r.change);
                      return (
                        <div
                          key={`${r.full || r.name}-${idx}`}
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-3 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                                  {r.name}
                                </span>
                                <span className="font-mono text-[10px] text-slate-400">
                                  {r._kindLabel}
                                </span>
                              </div>
                              <div className="text-xs text-slate-500 truncate">{r.description}</div>
                            </div>
                            {target && onSelectSymbol && (
                              <button
                                type="button"
                                onClick={() => onSelectSymbol(target.sym, target.src)}
                                title={`Open ${r.name} chart`}
                                className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer shrink-0"
                              >
                                <TrendingUp className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          <div className="flex items-baseline justify-between font-mono tabular-nums">
                            <AnimatedPrice
                              value={r.close}
                              symbolKey={`grid-${r.full || r.name}`}
                              className="text-lg font-bold text-slate-900 dark:text-slate-100"
                            />
                            <span
                              className={`text-xs font-bold ${
                                !Number.isFinite(chg)
                                  ? 'text-slate-400'
                                  : chg >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {Number.isFinite(chg)
                                ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`
                                : '—'}
                              {r.change_abs != null && (
                                <span className="font-normal opacity-80 ml-1">
                                  ({Number(r.change_abs) >= 0 ? '+' : ''}
                                  {fmtNum(r.change_abs)})
                                </span>
                              )}
                            </span>
                          </div>

                          {r._dayRange != null && (
                            <div className="space-y-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 relative">
                                <div
                                  className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-400 absolute top-1/2 -translate-y-1/2 -translate-x-1/2"
                                  style={{ left: `${r._dayRange}%` }}
                                />
                              </div>
                              <div className="flex justify-between">
                                <span>Low {fmtNum(r.low)}</span>
                                <span>High {fmtNum(r.high)}</span>
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-4 gap-1 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70 font-mono text-[10px] tabular-nums">
                            <div>
                              <div className="text-slate-400">1W</div>
                              <div
                                className={`font-semibold ${
                                  Number(r['Perf.W']) >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {r['Perf.W'] != null
                                  ? `${Number(r['Perf.W']) >= 0 ? '+' : ''}${fmtNum(r['Perf.W'])}%`
                                  : '—'}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-400">1M</div>
                              <div
                                className={`font-semibold ${
                                  Number(r['Perf.1M']) >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {r['Perf.1M'] != null
                                  ? `${Number(r['Perf.1M']) >= 0 ? '+' : ''}${fmtNum(r['Perf.1M'])}%`
                                  : '—'}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-400">YTD</div>
                              <div
                                className={`font-semibold ${
                                  Number(r['Perf.YTD']) >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {r['Perf.YTD'] != null
                                  ? `${Number(r['Perf.YTD']) >= 0 ? '+' : ''}${fmtNum(r['Perf.YTD'])}%`
                                  : '—'}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-400">RSI</div>
                              <div className="font-semibold text-slate-700 dark:text-slate-200">
                                {r.RSI != null ? fmtNum(r.RSI, 1) : '—'}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
        </section>
      )}

      {/* VIEW C: REGIONAL MULTI-HORIZON PULSE TABLE */}
      {isGlobalOrFuturesMode && displayMode === 'pulse' && (
        <section className="td-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Global Indices &amp; Futures · Multi-Horizon Performance &amp; RSI Pulse
              </h2>
              <p className="text-xs text-slate-500">
                Compare intraday, 1-week, 1-month, 3-month, YTD, 1-year trends and RSI positioning across regions.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-2.5 text-left">Benchmark</th>
                  <th className="py-2 px-2.5 text-left">Region</th>
                  <th className="py-2 px-2.5 text-left">Type</th>
                  <th className="py-2 px-2.5 text-right">Level</th>
                  <th className="py-2 px-2.5 text-right">1D %</th>
                  <th className="py-2 px-2.5 text-right">Gap %</th>
                  <th className="py-2 px-2.5 text-right">1W %</th>
                  <th className="py-2 px-2.5 text-right">1M %</th>
                  <th className="py-2 px-2.5 text-right">3M %</th>
                  <th className="py-2 px-2.5 text-right">YTD %</th>
                  <th className="py-2 px-2.5 text-right">1Y %</th>
                  <th className="py-2 px-2.5 text-right">RSI 14</th>
                  <th className="py-2 px-2.5 text-right">52W Pos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                {sortedRows.map((r, i) => {
                  const target = resolveTvRowTarget(r, mode, country);
                  const pctCell = (val: unknown) => {
                    const n = Number(val);
                    if (val == null || !Number.isFinite(n)) {
                      return <span className="text-slate-400">—</span>;
                    }
                    return (
                      <span
                        className={
                          n > 0
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : n < 0
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : ''
                        }
                      >
                        {n > 0 ? '+' : ''}
                        {n.toFixed(2)}%
                      </span>
                    );
                  };
                  return (
                    <tr
                      key={`pulse-${r.full || r.name}-${i}`}
                      onClick={() => {
                        const idxSpec = resolveIndexConstituentSpec(r.full);
                        if (idxSpec) {
                          openIndexConstituents(r.full, r.description || r.name);
                        } else if (target && onSelectSymbol) {
                          onSelectSymbol(target.sym, target.src);
                        }
                      }}
                      title={
                        resolveIndexConstituentSpec(r.full)
                          ? `Click row to fetch ${r.description || r.name} constituents`
                          : undefined
                      }
                      className="hover:bg-slate-50 dark:hover:bg-slate-900/60 cursor-pointer"
                    >
                      <td className="py-2 px-2.5 font-sans">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100 mr-1.5">
                          {r.name}
                        </span>
                        <span className="text-slate-500 text-[11px]">{r.description}</span>
                      </td>
                      <td className="py-2 px-2.5 font-sans text-slate-500">{r.region || '—'}</td>
                      <td className="py-2 px-2.5 font-sans text-slate-500">{r._kindLabel || '—'}</td>
                      <td className="py-2 px-2.5 text-right font-bold">
                        <AnimatedPrice value={r.close} symbolKey={`pulse-${r.full || r.name}`} />
                      </td>
                      <td className="py-2 px-2.5 text-right">{pctCell(r.change)}</td>
                      <td className="py-2 px-2.5 text-right">{pctCell(r._gap)}</td>
                      <td className="py-2 px-2.5 text-right">{pctCell(r['Perf.W'])}</td>
                      <td className="py-2 px-2.5 text-right">{pctCell(r['Perf.1M'])}</td>
                      <td className="py-2 px-2.5 text-right">{pctCell(r['Perf.3M'])}</td>
                      <td className="py-2 px-2.5 text-right">{pctCell(r['Perf.YTD'])}</td>
                      <td className="py-2 px-2.5 text-right">{pctCell(r['Perf.Y'])}</td>
                      <td className="py-2 px-2.5 text-right">
                        {r.RSI != null ? fmtNum(r.RSI, 1) : '—'}
                      </td>
                      <td className="py-2 px-2.5 text-right">
                        {r._range52 != null ? `${Number(r._range52).toFixed(0)}%` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Index / Basket Summary Strip + Leaders / Heavyweights (Stock Constituents & Crypto) */}
      {analytics && hasMarketCapData && (
        <section className="td-card p-4 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 font-mono tabular-nums">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Index Universe</div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {curSpec.name}
              </div>
              <div className="text-[11px] text-slate-400">{analytics.count} constituents</div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Combined Market Cap</div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {fmtBig(analytics.totalMcap)} {analytics.currency}
              </div>
              <div className="text-[11px] text-slate-400">
                Top 5 = {analytics.heavyweights.reduce((a, r) => a + (Number(r._weight) || 0), 0).toFixed(1)}% wt
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Cap-Weighted 1D</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  analytics.capWeightedChg == null
                    ? 'text-slate-400'
                    : analytics.capWeightedChg >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {analytics.capWeightedChg != null
                  ? `${analytics.capWeightedChg >= 0 ? '+' : ''}${analytics.capWeightedChg.toFixed(2)}%`
                  : '—'}
              </div>
              <div className="text-[11px] text-slate-400">
                {mode !== 'Crypto' && analytics.capWeightedGap != null ? (
                  <>
                    Gap:{' '}
                    <strong
                      className={
                        analytics.capWeightedGap >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      {analytics.capWeightedGap >= 0 ? '+' : ''}
                      {analytics.capWeightedGap.toFixed(2)}%
                    </strong>{' '}
                    ({analytics.gapUp}↑/{analytics.gapDn}↓)
                  </>
                ) : (
                  <>
                    Eq-weighted:{' '}
                    {analytics.eqAvgChg != null
                      ? `${analytics.eqAvgChg >= 0 ? '+' : ''}${analytics.eqAvgChg.toFixed(2)}%`
                      : '—'}
                  </>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Constituent Breadth</div>
              <div className="text-xs font-bold mt-1 flex items-center justify-between">
                <span className="text-emerald-600 dark:text-emerald-400">{analytics.adv} Up</span>
                <span className="text-rose-600 dark:text-rose-400">{analytics.dec} Dn</span>
              </div>
              <div className="h-1.5 w-full rounded-full overflow-hidden bg-rose-500/35 mt-1.5">
                <div
                  className="h-full bg-emerald-500"
                  style={{ width: `${analytics.breadthPct}%` }}
                />
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Median Constituent P/E</div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {analytics.medianPe != null ? `${analytics.medianPe.toFixed(1)}x` : '—'}
              </div>
              <div className="text-[11px] text-slate-400">{analytics.sectors.length} sectors</div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5">
              <div className="font-sans text-[11px] text-slate-500">Quick Filter</div>
              <div className="flex flex-wrap gap-1 mt-1">
                {(mode !== 'Crypto'
                  ? ([
                      { id: 'all', label: 'All' },
                      { id: 'gainers', label: 'Up' },
                      { id: 'losers', label: 'Dn' },
                      { id: 'gap_up', label: 'Gap+' },
                      { id: 'gap_dn', label: 'Gap-' },
                    ] as const)
                  : ([
                      { id: 'all', label: 'All' },
                      { id: 'gainers', label: 'Gainers' },
                      { id: 'losers', label: 'Losers' },
                    ] as const)
                ).map((dir) => (
                  <button
                    key={dir.id}
                    type="button"
                    onClick={() => setDirectionFilter(dir.id)}
                    className={`flex-1 py-1 px-1 rounded text-[10px] font-sans font-semibold cursor-pointer whitespace-nowrap ${
                      directionFilter === dir.id
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {dir.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Heavyweights, Top Gainers, Top Losers */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-1 border-t border-[var(--line)]">
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Top Weights by Market Cap
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono text-xs tabular-nums">
                {analytics.heavyweights.map((r) => {
                  const target = resolveTvRowTarget(r, mode, country);
                  const chg = Number(r.change);
                  return (
                    <button
                      key={`hw-${r.name}`}
                      type="button"
                      onClick={() => target && onSelectSymbol?.(target.sym, target.src)}
                      className="w-full py-1.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-900/50 px-1 rounded cursor-pointer text-left"
                    >
                      <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {r.name}{' '}
                        <span className="font-normal text-[11px] text-slate-400">
                          {Number(r._weight || 0).toFixed(1)}%
                        </span>
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        <span className="text-slate-600 dark:text-slate-300">{fmtBig(r[mcapField])}</span>
                        <span
                          className={`font-semibold w-14 text-right ${
                            chg >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {Number.isFinite(chg) ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%` : '—'}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                Session Leaders
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono text-xs tabular-nums">
                {analytics.gainers.map((r) => {
                  const target = resolveTvRowTarget(r, mode, country);
                  const chg = Number(r.change);
                  return (
                    <button
                      key={`lead-${r.name}`}
                      type="button"
                      onClick={() => target && onSelectSymbol?.(target.sym, target.src)}
                      className="w-full py-1.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-900/50 px-1 rounded cursor-pointer text-left"
                    >
                      <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {r.name}{' '}
                        <span className="font-sans font-normal text-[11px] text-slate-400 truncate">
                          {r.description}
                        </span>
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        <AnimatedPrice
                          value={r.close}
                          symbolKey={`lead-${r.full || r.name}`}
                          className="text-slate-500"
                        />
                        <span className="font-bold text-emerald-600 dark:text-emerald-400 w-14 text-right">
                          +{chg.toFixed(2)}%
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                Session Laggards
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono text-xs tabular-nums">
                {analytics.losers.map((r) => {
                  const target = resolveTvRowTarget(r, mode, country);
                  const chg = Number(r.change);
                  return (
                    <button
                      key={`lag-${r.name}`}
                      type="button"
                      onClick={() => target && onSelectSymbol?.(target.sym, target.src)}
                      className="w-full py-1.5 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-900/50 px-1 rounded cursor-pointer text-left"
                    >
                      <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {r.name}{' '}
                        <span className="font-sans font-normal text-[11px] text-slate-400 truncate">
                          {r.description}
                        </span>
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        <AnimatedPrice
                          value={r.close}
                          symbolKey={`lag-${r.full || r.name}`}
                          className="text-slate-500"
                        />
                        <span className="font-bold text-rose-600 dark:text-rose-400 w-14 text-right">
                          {chg.toFixed(2)}%
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* VIEW 1: CONSTITUENT / COMPARISON DATA TABLE */}
      {displayMode === 'table' && (
        <section ref={constituentsSectionRef} className="td-card p-4 space-y-3 scroll-mt-16">
          {mode === 'Stock indices' && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
                {(
                  [
                    { id: 'overview', label: 'Overview & Weight' },
                    { id: 'performance', label: 'Multi-Period Perf' },
                    { id: 'valuation', label: 'Valuation, RSI & 52W Range' },
                  ] as { id: StockTablePreset; label: string }[]
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setStockPreset(p.id)}
                    className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                      stockPreset === p.id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                Showing {sortedRows.length} of {rows.length} · Click column headers to sort
              </span>
            </div>
          )}

          {isGlobalOrFuturesMode && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
                  {(
                    [
                      { id: 'intraday', label: 'Spot / Day Range & RSI' },
                      { id: 'performance', label: '1W / 1M / 3M / YTD / 1Y' },
                    ] as { id: GlobalTablePreset; label: string }[]
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setGlobalPreset(p.id)}
                      className={`px-3 py-1 rounded-md font-medium cursor-pointer ${
                        globalPreset === p.id
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {mode === 'Global indices & futures' && (
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5 text-xs">
                    {(['all', 'spot', 'futures'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setGlobalTypeFilter(t)}
                        className={`px-2.5 py-1 rounded-md font-medium capitalize cursor-pointer ${
                          globalTypeFilter === t
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        {t === 'all' ? 'All' : t === 'spot' ? 'Spot Only' : 'Futures Only'}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <span className="font-mono text-[11px] text-slate-400">
                Showing {sortedRows.length} of {rows.length} · Click headers to sort
              </span>
            </div>
          )}

          <div className="overflow-x-auto max-h-[65vh] overflow-y-auto border border-slate-100 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800 z-10">
                <tr>
                  <th className="py-2 px-2.5 text-left">#</th>
                  {activeCols.map((c) => (
                    <th
                      key={c.key}
                      onClick={() => {
                        const isStr = ['name', 'description', 'sector', 'region'].includes(c.key);
                        setSortDir(sortKey === c.key ? -sortDir : isStr ? 1 : -1);
                        setSortKey(c.key);
                      }}
                      className={`py-2 px-2.5 cursor-pointer select-none whitespace-nowrap ${
                        c.align === 'l' ? 'text-left' : 'text-right'
                      }`}
                    >
                      {c.label}
                      {sortKey === c.key ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}
                    </th>
                  ))}
                  <th className="py-2 px-2.5 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
                {sortedRows.map((r, i) => {
                  const target = resolveTvRowTarget(r, mode, country);
                  const idxSpec = isGlobalOrFuturesMode ? resolveIndexConstituentSpec(r.full) : null;
                  const isPinned = target
                    ? watchlist.some(
                        (w) =>
                          w.source === target.src &&
                          w.symbol.toUpperCase() === target.sym.toUpperCase()
                      )
                    : false;
                  return (
                    <tr
                      key={`${r.full || r.name}-${i}`}
                      onClick={() => {
                        if (idxSpec) {
                          openIndexConstituents(r.full, r.description || r.name);
                        }
                      }}
                      title={
                        idxSpec
                          ? `Click row to fetch ${idxSpec.name} constituents`
                          : undefined
                      }
                      className={`hover:bg-slate-50 dark:hover:bg-slate-900/60 ${
                        idxSpec ? 'cursor-pointer' : ''
                      }`}
                    >
                      <td className="py-1.5 px-2.5 font-mono text-slate-400">{i + 1}</td>
                      {activeCols.map((d) => {
                        const v = r[d.key];
                        if (d.key === 'name') {
                          return (
                            <td
                              key={d.key}
                              className="py-1.5 px-2.5 font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap"
                            >
                              {v ?? '—'}
                            </td>
                          );
                        }
                        if (d.type === 'weight') {
                          const w = Number(v);
                          if (v == null || !Number.isFinite(w)) {
                            return (
                              <td key={d.key} className="py-1.5 px-2.5 text-right font-mono text-slate-400">
                                —
                              </td>
                            );
                          }
                          return (
                            <td key={d.key} className="py-1.5 px-2.5 text-right font-mono whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <div className="w-12 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden hidden sm:block">
                                  <div
                                    className="h-full bg-blue-500"
                                    style={{ width: `${Math.min(100, w * 7)}%` }}
                                  />
                                </div>
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {w.toFixed(2)}%
                                </span>
                              </div>
                            </td>
                          );
                        }
                        if (d.type === 'dayRange') {
                          const pos = Number(v);
                          if (v == null || !Number.isFinite(pos)) {
                            return (
                              <td key={d.key} className="py-1.5 px-2.5 text-right font-mono text-slate-400">
                                —
                              </td>
                            );
                          }
                          return (
                            <td
                              key={d.key}
                              title={`Day Low: ${fmtNum(r.low)} · Day High: ${fmtNum(r.high)}`}
                              className="py-1.5 px-2.5 text-right font-mono whitespace-nowrap"
                            >
                              <div className="inline-flex items-center gap-1.5">
                                <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 relative">
                                  <div
                                    className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-400 absolute top-1/2 -translate-y-1/2 -translate-x-1/2"
                                    style={{ left: `${pos}%` }}
                                  />
                                </div>
                                <span className="text-[11px] text-slate-500 w-9 text-right">
                                  {pos.toFixed(0)}%
                                </span>
                              </div>
                            </td>
                          );
                        }
                        if (d.type === 'range52') {
                          const pos = Number(v);
                          if (v == null || !Number.isFinite(pos)) {
                            return (
                              <td key={d.key} className="py-1.5 px-2.5 text-right font-mono text-slate-400">
                                —
                              </td>
                            );
                          }
                          return (
                            <td
                              key={d.key}
                              title={`52W Low: ${fmtNum(r.price_52_week_low)} · 52W High: ${fmtNum(r.price_52_week_high)}`}
                              className="py-1.5 px-2.5 text-right font-mono whitespace-nowrap"
                            >
                              <div className="inline-flex items-center gap-1.5">
                                <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 relative">
                                  <div
                                    className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-400 absolute top-1/2 -translate-y-1/2 -translate-x-1/2"
                                    style={{ left: `${pos}%` }}
                                  />
                                </div>
                                <span className="text-[11px] text-slate-500 w-9 text-right">
                                  {pos.toFixed(0)}%
                                </span>
                              </div>
                            </td>
                          );
                        }
                        if (d.type === 'str') {
                          return (
                            <td
                              key={d.key}
                              title={d.key === 'description' ? String(v || '') : undefined}
                              className="py-1.5 px-2.5 text-slate-600 dark:text-slate-300 max-w-[200px] truncate"
                            >
                              {v ?? '—'}
                            </td>
                          );
                        }
                        if (d.type === 'pct') {
                          const n = Number(v);
                          const cls =
                            v == null || !Number.isFinite(n)
                              ? ''
                              : n > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : n < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : '';
                          const gapTip =
                            d.key === '_gap' && r.open != null
                              ? `Open: ${fmtNum(r.open)}${r._prevClose != null ? ` · Prev Close: ${fmtNum(r._prevClose)}` : ''}`
                              : undefined;
                          return (
                            <td
                              key={d.key}
                              title={gapTip}
                              className={`py-1.5 px-2.5 text-right font-mono font-medium whitespace-nowrap ${cls}`}
                            >
                              {v == null || !Number.isFinite(n)
                                ? '—'
                                : `${n > 0 ? '+' : ''}${fmtNum(n)}%`}
                            </td>
                          );
                        }
                        if (d.type === 'big') {
                          return (
                            <td key={d.key} className="py-1.5 px-2.5 text-right font-mono whitespace-nowrap">
                              {fmtBig(v)}
                            </td>
                          );
                        }
                        const dec =
                          d.type === 'num1' ? 1 : d.type === 'num3' ? 3 : d.type === 'num4' ? 4 : 2;
                        if (d.key === 'close') {
                          return (
                            <td key={d.key} className="py-1.5 px-2.5 text-right font-mono whitespace-nowrap">
                              <AnimatedPrice
                                value={v}
                                symbolKey={String(r.full || r.name || '')}
                                decimals={dec}
                                className="px-1 -mx-1"
                                suffix={
                                  r.currency ? (
                                    <span className="text-[10px] text-slate-400 ml-1">{r.currency}</span>
                                  ) : undefined
                                }
                              />
                            </td>
                          );
                        }
                        return (
                          <td key={d.key} className="py-1.5 px-2.5 text-right font-mono whitespace-nowrap">
                            {fmtNum(v, dec)}
                          </td>
                        );
                      })}
                      <td
                        className="py-1.5 px-2.5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {target && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                if (isPinned) {
                                  onToast?.(`${target.sym} is already on your watchlist.`);
                                  return;
                                }
                                await addWatchlistItem({
                                  symbol: target.sym,
                                  source: target.src,
                                  label:
                                    typeof r.description === 'string' ? r.description : undefined,
                                });
                                onToast?.(`Added ${target.sym} to Watchlist.`);
                              }}
                              title={isPinned ? 'On Watchlist' : `Pin ${target.sym} to Watchlist`}
                              className={`p-1 rounded border border-slate-200 dark:border-slate-800 cursor-pointer ${
                                isPinned
                                  ? 'text-amber-500 border-amber-400/50'
                                  : 'text-slate-400 hover:text-amber-500'
                              }`}
                            >
                              <Star className="w-3 h-3" fill={isPinned ? 'currentColor' : 'none'} />
                            </button>
                            {onSelectSymbol && (
                              <button
                                type="button"
                                onClick={() => onSelectSymbol(target.sym, target.src)}
                                title={`Open ${target.sym} in Chart`}
                                className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                              >
                                <TrendingUp className="w-3 h-3" />
                              </button>
                            )}
                            {onSimulateSymbol && (
                              <button
                                type="button"
                                onClick={() => onSimulateSymbol(target.sym, target.src)}
                                title={`Paper trade ${target.sym}`}
                                className="p-1 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
                              >
                                <Play className="w-3 h-3" />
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
                    <td colSpan={activeCols.length + 2} className="py-8 text-center text-slate-400">
                      {loading ? 'Loading TradingView scanner…' : status}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SELECTED INDEX / LIST HEATMAP SECTION */}
      {(sortedRows.length > 0 || enrichedRows.length > 0) && (
        <TvSelectedHeatmap
          title={curSpec.name}
          rows={sortedRows}
          allRows={enrichedRows}
          mode={mode}
          mcapField={mcapField}
          theme={theme}
          sectorFilter={sectorFilter}
          onToggleSectorFilter={(nextSec) => setSectorFilter(nextSec)}
          resolveTarget={resolveSelectedTarget}
          onSelectSymbol={onSelectSymbol}
          onOpenMultiChart={onOpenMultiChart}
        />
      )}

      {/* VIEW 3: SECTOR WEIGHT & PERFORMANCE BREAKDOWN */}
      {displayMode === 'sectors' && analytics && (
        <section className="td-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {curSpec.name} · Sector Weight &amp; Performance Breakdown
              </h2>
              <p className="text-xs text-slate-500">
                Click any sector row to filter the constituents table directly to that sector.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-2.5 text-left">Sector</th>
                  <th className="py-2 px-2.5 text-right">Stocks</th>
                  <th className="py-2 px-2.5 text-right">Index Weight %</th>
                  <th className="py-2 px-2.5 text-right">Combined Mkt Cap</th>
                  <th className="py-2 px-2.5 text-right">Cap-Wtd 1D %</th>
                  <th className="py-2 px-2.5 text-right">Eq-Wtd 1D %</th>
                  <th className="py-2 px-2.5 text-right">Avg Gap %</th>
                  <th className="py-2 px-2.5 text-right">Avg 1M %</th>
                  <th className="py-2 px-2.5 text-right">Adv / Dec</th>
                  <th className="py-2 px-2.5 text-left">Largest Constituent</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 tabular-nums">
                {analytics.sectors.map((s) => (
                  <tr
                    key={s.sector}
                    onClick={() => {
                      setSectorFilter(s.sector);
                      setDisplayMode('table');
                    }}
                    className="hover:bg-slate-50 dark:hover:bg-slate-900/60 cursor-pointer"
                  >
                    <td className="py-2 px-2.5 font-semibold text-slate-900 dark:text-slate-100">
                      {s.sector}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono">{s.count}</td>
                    <td className="py-2 px-2.5 text-right font-mono">
                      <div className="inline-flex items-center gap-2">
                        <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div className="h-full bg-blue-500" style={{ width: `${Math.min(100, s.weightPct * 2)}%` }} />
                        </div>
                        <span className="font-semibold w-12 text-right">{s.weightPct.toFixed(1)}%</span>
                      </div>
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono">{fmtBig(s.totalMcap)}</td>
                    <td
                      className={`py-2 px-2.5 text-right font-mono font-bold ${
                        s.capChgPct == null
                          ? 'text-slate-400'
                          : s.capChgPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {s.capChgPct != null ? `${s.capChgPct >= 0 ? '+' : ''}${s.capChgPct.toFixed(2)}%` : '—'}
                    </td>
                    <td
                      className={`py-2 px-2.5 text-right font-mono ${
                        s.eqChgPct == null
                          ? 'text-slate-400'
                          : s.eqChgPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {s.eqChgPct != null ? `${s.eqChgPct >= 0 ? '+' : ''}${s.eqChgPct.toFixed(2)}%` : '—'}
                    </td>
                    <td
                      className={`py-2 px-2.5 text-right font-mono ${
                        s.avgGapPct == null
                          ? 'text-slate-400'
                          : s.avgGapPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {s.avgGapPct != null ? `${s.avgGapPct >= 0 ? '+' : ''}${s.avgGapPct.toFixed(2)}%` : '—'}
                    </td>
                    <td
                      className={`py-2 px-2.5 text-right font-mono ${
                        s.avg1MPct == null
                          ? 'text-slate-400'
                          : s.avg1MPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {s.avg1MPct != null ? `${s.avg1MPct >= 0 ? '+' : ''}${s.avg1MPct.toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono">
                      <span className="text-emerald-600 dark:text-emerald-400">{s.adv}</span>
                      <span className="text-slate-400"> / </span>
                      <span className="text-rose-600 dark:text-rose-400">{s.dec}</span>
                    </td>
                    <td className="py-2 px-2.5 font-mono text-slate-600 dark:text-slate-300">
                      {s.topStock ? `${s.topStock.name} (${fmtBig(s.topStock[mcapField])})` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
