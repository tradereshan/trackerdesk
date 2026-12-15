import { MacroSignal, SymbolSource, UnifiedNotification } from '../types';
import { evaluateIndiaPerspective } from './indiaMacroLens';

/** Maximum retention window for displaying old alerts (2 days). */
export const MAX_ALERT_AGE_MS = 2 * 24 * 60 * 60 * 1000;

const SYMBOL_ALIAS_MAP: Record<string, string> = {
  // Global Major Indices & Macro Stress
  '^GSPC': 'SPX',
  SPX: 'SPX',
  '^NDX': 'NDX',
  '^IXIC': 'NDX',
  NDX: 'NDX',
  '^DJI': 'DOW',
  DOW: 'DOW',
  '^RUT': 'RUT',
  RUT: 'RUT',
  '^TNX': 'US10Y',
  US10Y: 'US10Y',
  '^VIX': 'VIX',
  VIX: 'VIX',
  // Indian Major Indices & Volatility
  '^NSEI': 'NIFTY',
  NIFTY: 'NIFTY',
  'NIFTY1!': 'NIFTY',
  '^NSEBANK': 'BANKNIFTY',
  BNK: 'BANKNIFTY',
  BANKNIFTY: 'BANKNIFTY',
  '^BSESN': 'SENSEX',
  BSE: 'SENSEX',
  SENSEX: 'SENSEX',
  '^CNXIT': 'NIFTYIT',
  NIFTYIT: 'NIFTYIT',
  '^CNXFIN': 'FINNIFTY',
  FINNIFTY: 'FINNIFTY',
  '^NSEMDCP50': 'NIFTYMID50',
  NIFTYMID50: 'NIFTYMID50',
  '^INDIAVIX': 'INDIAVIX',
  INDIAVIX: 'INDIAVIX',
  // Europe & Asia Indices
  '^GDAXI': 'DAX',
  DAX: 'DAX',
  '^FTSE': 'FTSE',
  FTSE: 'FTSE',
  '^N225': 'NIKKEI',
  NIK: 'NIKKEI',
  NIKKEI: 'NIKKEI',
  '^HSI': 'HSI',
  HSI: 'HSI',
  // Futures
  'ES=F': 'ES',
  'ES1!': 'ES',
  'NQ=F': 'NQ',
  'NQ1!': 'NQ',
  'MNQ=F': 'NQ',
  'YM=F': 'YM',
  'YM1!': 'YM',
  // Gold, XAUT, Silver & Crude
  'GC=F': 'GOLD',
  GOLD: 'GOLD',
  XAU: 'GOLD',
  XAUUSDT: 'GOLD',
  PAXG: 'GOLD',
  PAXGUSDT: 'GOLD',
  'PAXG-USD': 'GOLD',
  XAUT: 'XAUT',
  XAUTUSDT: 'XAUT',
  'XAUT-USD': 'XAUT',
  'SI=F': 'SILVER',
  SILVER: 'SILVER',
  XAG: 'SILVER',
  XAGUSDT: 'SILVER',
  'CL=F': 'CRUDE',
  CRUDE: 'CRUDE',
  CLUSDT: 'CRUDE',
  'BZ=F': 'BRENT',
  BRENT: 'BRENT',
  'NG=F': 'NATGAS',
  NATGAS: 'NATGAS',
  'HG=F': 'COPPER',
  COPPER: 'COPPER',
  // Dollar Index & High-Impact Forex (India + G7)
  'DX-Y.NYB': 'DXY',
  DXY: 'DXY',
  'USDINR=X': 'USDINR',
  'USD/INR': 'USDINR',
  USDINR: 'USDINR',
  'EURINR=X': 'EURINR',
  'EUR/INR': 'EURINR',
  EURINR: 'EURINR',
  'GBPINR=X': 'GBPINR',
  'GBP/INR': 'GBPINR',
  GBPINR: 'GBPINR',
  'JPYINR=X': 'JPYINR',
  'JPY/INR': 'JPYINR',
  JPYINR: 'JPYINR',
  'EURUSD=X': 'EURUSD',
  'EUR/USD': 'EURUSD',
  EURUSD: 'EURUSD',
  'USDJPY=X': 'USDJPY',
  'USD/JPY': 'USDJPY',
  USDJPY: 'USDJPY',
  'GBPUSD=X': 'GBPUSD',
  'GBP/USD': 'GBPUSD',
  GBPUSD: 'GBPUSD',
  'AUDUSD=X': 'AUDUSD',
  'AUD/USD': 'AUDUSD',
  AUDUSD: 'AUDUSD',
  'USDCNY=X': 'USDCNY',
  'USD/CNY': 'USDCNY',
  USDCNY: 'USDCNY',
  'USDCNH=X': 'USDCNH',
  'USD/CNH': 'USDCNH',
  USDCNH: 'USDCNH',
};

/**
 * Preferred alert universe:
 * - User core picks: BTC, ETH, SOL, ZEC, CRUDE (+ BRENT), XAUT (+ GOLD), SILVER
 * - Other Top 10 Crypto majors: BNB, XRP, DOGE, ADA, TRX, AVAX, TON, LINK, SUI, SHIB, BCH, LTC, DOT
 * - Indian Major Indices: NIFTY, BANKNIFTY, SENSEX, NIFTYIT, FINNIFTY, NIFTYMID50, INDIAVIX
 * - Global Major Indices & Macro Stress: SPX, ES, NDX, NQ, DOW, YM, RUT, FTSE, DAX, NIKKEI, HSI, VIX, US10Y
 * - Dollar Index, USD/INR & Large-Impact FX: DXY, USDINR, EURINR, GBPINR, JPYINR, EURUSD, USDJPY, GBPUSD, AUDUSD, USDCNY, USDCNH
 */
export const PREFERRED_ALERT_SYMBOLS: ReadonlySet<string> = new Set([
  'BTC',
  'ETH',
  'SOL',
  'ZEC',
  'XAUT',
  'GOLD',
  'SILVER',
  'CRUDE',
  'BRENT',
  'BNB',
  'XRP',
  'DOGE',
  'ADA',
  'TRX',
  'AVAX',
  'TON',
  'LINK',
  'SUI',
  'SHIB',
  'BCH',
  'LTC',
  'DOT',
  'NIFTY',
  'BANKNIFTY',
  'SENSEX',
  'NIFTYIT',
  'FINNIFTY',
  'NIFTYMID50',
  'INDIAVIX',
  'SPX',
  'ES',
  'NDX',
  'NQ',
  'DOW',
  'YM',
  'RUT',
  'FTSE',
  'DAX',
  'NIKKEI',
  'HSI',
  'VIX',
  'US10Y',
  'DXY',
  'USDINR',
  'EURINR',
  'GBPINR',
  'JPYINR',
  'EURUSD',
  'USDJPY',
  'GBPUSD',
  'AUDUSD',
  'USDCNY',
  'USDCNH',
]);

/**
 * Canonicalizes symbol variants (e.g. BTCUSDT, BTC-USD, CRYPTO:BTCUSD, BTC)
 * into a single asset key ("BTC") so each symbol maintains one updatable alarm.
 */
export function normalizeAlarmSymbol(raw?: string | null): string {
  if (!raw) return '';
  let s = String(raw).trim().toUpperCase();
  if (!s) return '';

  if (s.includes(':')) {
    s = s.split(':').pop() || s;
  }

  if (SYMBOL_ALIAS_MAP[s]) {
    return SYMBOL_ALIAS_MAP[s];
  }

  if (s.endsWith('.NS') || s.endsWith('.BO')) {
    s = s.slice(0, -3);
  }

  if (s.endsWith('=X')) {
    s = s.slice(0, -2);
  }
  if (/^[A-Z]{3}\/[A-Z]{3}$/.test(s)) {
    return s.replace('/', '');
  }

  const slashMatch = s.match(/^([A-Z0-9]{2,12})\/(?:USDT|USDC|BUSD|FDUSD|USD)$/);
  if (slashMatch) return SYMBOL_ALIAS_MAP[slashMatch[1]] || slashMatch[1];

  const dashMatch = s.match(/^([A-Z0-9]{2,12})-(?:USDT|USDC|BUSD|FDUSD|USD)$/);
  if (dashMatch) return SYMBOL_ALIAS_MAP[dashMatch[1]] || dashMatch[1];

  const quoteMatch = s.match(/^([A-Z0-9]{2,12})(?:USDT|USDC|BUSD|FDUSD)$/);
  if (quoteMatch) return SYMBOL_ALIAS_MAP[quoteMatch[1]] || quoteMatch[1];

  if (s.endsWith('USD') && s.length > 5 && !/^(EURUSD|GBPUSD|AUDUSD|NZDUSD)$/.test(s)) {
    const base = s.slice(0, -3);
    return SYMBOL_ALIAS_MAP[base] || base;
  }

  return SYMBOL_ALIAS_MAP[s] || s;
}

export function isPreferredAlertSymbol(raw?: string | null): boolean {
  const norm = normalizeAlarmSymbol(raw);
  return Boolean(norm && PREFERRED_ALERT_SYMBOLS.has(norm));
}

export function isPreferredMacroSignal(sig: Pick<MacroSignal, 'title'>): boolean {
  const rawSym = extractMacroSignalSymbol(sig);
  if (rawSym) {
    return isPreferredAlertSymbol(rawSym);
  }
  return true;
}

export function inferSymbolSource(rawSymbol?: string): SymbolSource | undefined {
  if (!rawSymbol) return undefined;
  const s = rawSymbol.trim().toUpperCase();
  if (!s) return undefined;
  if (/(?:USDT|USDC|BUSD|FDUSD)$/.test(s)) return 'bn';
  if (
    s.startsWith('^') ||
    s.endsWith('=F') ||
    s.endsWith('=X') ||
    s.endsWith('-USD') ||
    s.endsWith('.NYB') ||
    s.endsWith('.NS')
  ) {
    return 'yf';
  }
  return undefined;
}

const SINGLE_SYMBOL_TITLE_PREFIX =
  /^(?:BREAKOUT|BREAKDOWN|INR\s*[▲▼](?:\s*\([^)]+\))?|DOLLAR\s+(?:FALL|SURGE)(?:\s*\([^)]+\))?|INDIA\s+(?:TAILWIND|HEADWIND)(?:\s*\([^)]+\))?)\s*·\s*([^\s—·]+)/i;

/**
 * Extracts the primary symbol token from standard alert messages when `symbol` isn't passed explicitly.
 */
export function extractSymbolFromAlertMessage(message: string): string | undefined {
  const m = String(message || '').trim();
  if (!m) return undefined;

  const macroMatch = m.match(SINGLE_SYMBOL_TITLE_PREFIX);
  if (macroMatch?.[1]) return macroMatch[1].trim();

  // "Price Alert: BTCUSDT hit ..." / "Indicator Alert: BTCUSDT (1h) ..." / "Breakout Alert: BTC (15m) ..."
  const colonMatch = m.match(/^(?:Price|Indicator|Breakout)\s+Alert:\s*([^\s(]+)/i);
  if (colonMatch?.[1]) return colonMatch[1].trim();

  // "BTC (Bitcoin) BREAKOUT ↑ at ..." or "USD/INR (USD / INR) DOLLAR FALL → INR ▲ at ..."
  const tickerStripMatch = m.match(
    /^([A-Z0-9^./!-]{2,16})\s+\([^)]+\)\s+(?:BREAKOUT|BREAKDOWN|DOLLAR\s+(?:FALL|UP)|INDIA\s+(?:TAILWIND|HEADWIND))\b/i
  );
  if (tickerStripMatch?.[1]) return tickerStripMatch[1].trim();

  return undefined;
}

export function extractMacroSignalSymbol(sig: Pick<MacroSignal, 'title'>): string | undefined {
  const match = String(sig.title || '').trim().match(SINGLE_SYMBOL_TITLE_PREFIX);
  return match?.[1]?.trim() || undefined;
}

/**
 * Determines UI color tone ('bull' = green, 'bear' = red, 'neutral') honoring India lens
 * where Dollar (DXY, USD/INR) or Crude falling is GREEN for the Rupees market.
 */
export function getAlertTone(
  n: Pick<UnifiedNotification, 'category' | 'message' | 'symbol'>
): 'bull' | 'bear' | 'neutral' {
  const msg = String(n.message || '');
  const upper = msg.toUpperCase();

  if (
    upper.includes('INR ▲') ||
    upper.includes('DOLLAR FALL') ||
    upper.includes('INDIA TAILWIND') ||
    upper.includes('INDIA HEDGE') ||
    upper.includes('RISK-ON') ||
    upper.includes('BROADLY UP') ||
    upper.includes('USD DOWN')
  ) {
    return 'bull';
  }
  if (
    upper.includes('INR ▼') ||
    upper.includes('DOLLAR SURGE') ||
    upper.includes('DOLLAR UP') ||
    upper.includes('INDIA HEADWIND') ||
    upper.includes('RISK-OFF') ||
    upper.includes('BROADLY DOWN') ||
    upper.includes('CRUDE UP + USD/INR UP')
  ) {
    return 'bear';
  }

  const sym = n.symbol || extractSymbolFromAlertMessage(msg);
  const pctMatch = msg.match(/([+-]\d+(?:\.\d+)?)%/);
  if (sym && pctMatch) {
    const pct = Number(pctMatch[1]);
    if (Number.isFinite(pct)) {
      const ev = evaluateIndiaPerspective(sym, pct, true);
      if (ev.sentiment === 'positive') return 'bull';
      if (ev.sentiment === 'negative') return 'bear';
    }
  }

  if (upper.includes('BREAKOUT ↑') || upper.startsWith('BREAKOUT ·')) return 'bull';
  if (upper.includes('BREAKDOWN ↓') || upper.startsWith('BREAKDOWN ·')) return 'bear';
  return 'neutral';
}

/**
 * Produces a canonical dedupe key so all market alerts (`price`, `breakout`, `macro`)
 * for the same symbol share one single updatable slot.
 */
export function getNotificationAlarmKey(
  n: Pick<UnifiedNotification, 'id' | 'category' | 'message' | 'symbol'>
): string {
  if (n.category === 'price' || n.category === 'breakout' || n.category === 'macro') {
    const rawSym = n.symbol || extractSymbolFromAlertMessage(n.message);
    const normSym = normalizeAlarmSymbol(rawSym);
    if (normSym) {
      return `alarm:${normSym}`;
    }
    const head = n.message.split('—')[0].trim().toUpperCase();
    return `macro:${head}`;
  }
  return `log:${n.id}`;
}

export function getMacroSignalAlarmKey(sig: Pick<MacroSignal, 'title'>): string {
  const rawSym = extractMacroSignalSymbol(sig);
  const normSym = normalizeAlarmSymbol(rawSym);
  if (normSym) {
    return `alarm:${normSym}`;
  }
  return `macro:${String(sig.title || '').trim().toUpperCase()}`;
}

export function isAlertWithinMaxAge(atMs: number | undefined, now = Date.now()): boolean {
  if (!atMs || !Number.isFinite(atMs)) return false;
  return now - atMs <= MAX_ALERT_AGE_MS;
}

/**
 * Filters out alerts older than the 2-day retention window and auto-alerts for non-preferred symbols,
 * always sorted newest-first so the latest alert stays on top.
 */
export function filterRecentNotifications(
  items: UnifiedNotification[],
  now = Date.now()
): UnifiedNotification[] {
  return items
    .filter((item) => {
      if (!isAlertWithinMaxAge(item.atMs, now)) return false;
      if (item.category === 'breakout' || item.category === 'macro') {
        const sym = item.symbol || extractSymbolFromAlertMessage(item.message);
        if (sym && !isPreferredAlertSymbol(sym)) return false;
      }
      return true;
    })
    .sort((a, b) => (b.atMs || 0) - (a.atMs || 0));
}

/**
 * Collapses historical duplicate alert rows in notifications to 1 newest row per symbol,
 * pruning entries older than 2 days or outside the preferred alert universe, sorted latest-first.
 */
export function dedupeNotifications(
  items: UnifiedNotification[],
  now = Date.now()
): UnifiedNotification[] {
  const ordered = filterRecentNotifications(items, now);
  const seen = new Map<string, UnifiedNotification>();
  const result: UnifiedNotification[] = [];

  for (const item of ordered) {
    const extractedSym = item.symbol || extractSymbolFromAlertMessage(item.message);
    const normalizedItem: UnifiedNotification = {
      ...item,
      symbol: item.symbol || extractedSym,
      source: item.source || inferSymbolSource(extractedSym),
    };
    const key = getNotificationAlarmKey(normalizedItem);
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, normalizedItem);
      result.push(normalizedItem);
    } else if (!normalizedItem.read && existing.read) {
      existing.read = false;
    }
  }

  return result;
}
