import { FastInfoRow, SymbolSource } from '../types';
import { binanceRest, fetchYahooKlines } from './marketApi';

export interface LiveQuoteResult {
  symbol: string;
  source: SymbolSource;
  price: number;
  changePct: number | null;
  currency: 'INR' | 'USD';
  at: number;
}

const quoteCache = new Map<string, { data: LiveQuoteResult; expiresAt: number }>();

export function detectAssetCurrency(symbol: string, source: SymbolSource): 'INR' | 'USD' {
  const s = symbol.trim().toUpperCase();
  if (source === 'nse' || s.endsWith('.NS') || s.endsWith('.BO') || s === '^NSEI' || s === '^NSEBANK' || s === '^CNXIT' || s === '^BSESN') {
    return 'INR';
  }
  return 'USD';
}

export function getUsdInrRate(snapshotRows: FastInfoRow[]): number {
  const row = snapshotRows.find(
    (r) => r.status === 'ok' && (r.symbol === 'USDINR=X' || r.symbol === 'INR=X')
  );
  const p = row ? Number(row.price) : NaN;
  return Number.isFinite(p) && p > 50 && p < 200 ? p : 84.5;
}

export function findSnapshotQuote(
  symbol: string,
  source: SymbolSource,
  snapshotRows: FastInfoRow[]
): LiveQuoteResult | null {
  const raw = symbol.trim().toUpperCase();
  if (!raw || !snapshotRows.length) return null;

  const candidates = new Set<string>([raw]);
  if (source === 'nse' && !raw.endsWith('.NS')) candidates.add(`${raw}.NS`);
  if (source === 'bn' && raw.endsWith('USDT')) candidates.add(`${raw.replace(/USDT$/, '')}-USD`);

  for (const r of snapshotRows) {
    if (r.status !== 'ok') continue;
    const rs = String(r.symbol || '').trim().toUpperCase();
    if (!candidates.has(rs)) continue;
    const p = Number(r.price);
    if (!Number.isFinite(p) || p <= 0) continue;
    const chg = Number(r.change_pct);
    return {
      symbol: raw,
      source,
      price: p,
      changePct: Number.isFinite(chg) ? chg : null,
      currency: detectAssetCurrency(raw, source),
      at: Date.now(),
    };
  }
  return null;
}

export async function fetchLiveQuote(
  symbol: string,
  source: SymbolSource,
  snapshotRows: FastInfoRow[] = [],
  force = false
): Promise<LiveQuoteResult | null> {
  const clean = symbol.trim().toUpperCase();
  if (!clean) return null;

  const snap = findSnapshotQuote(clean, source, snapshotRows);
  if (snap && !force) {
    return snap;
  }

  const key = `${source}:${clean}`;
  const cached = quoteCache.get(key);
  if (!force && cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    if (source === 'bn') {
      const data = await binanceRest<{ lastPrice?: string; priceChangePercent?: string }>(
        'spot',
        `/ticker/24hr?symbol=${encodeURIComponent(clean)}`
      );
      const p = Number(data?.lastPrice);
      if (Number.isFinite(p) && p > 0) {
        const chg = Number(data?.priceChangePercent);
        const res: LiveQuoteResult = {
          symbol: clean,
          source,
          price: p,
          changePct: Number.isFinite(chg) ? chg : null,
          currency: 'USD',
          at: Date.now(),
        };
        quoteCache.set(key, { data: res, expiresAt: Date.now() + 8000 });
        return res;
      }
    } else {
      const yfSym = source === 'nse' && !clean.endsWith('.NS') ? `${clean}.NS` : clean;
      const candles = await fetchYahooKlines(yfSym, '1d', 5);
      if (candles.length > 0) {
        const last = candles[candles.length - 1];
        const prev = candles.length > 1 ? candles[candles.length - 2].c : last.o;
        const chgPct = prev > 0 ? ((last.c - prev) / prev) * 100 : null;
        const res: LiveQuoteResult = {
          symbol: clean,
          source,
          price: last.c,
          changePct: chgPct,
          currency: detectAssetCurrency(clean, source),
          at: Date.now(),
        };
        quoteCache.set(key, { data: res, expiresAt: Date.now() + 15000 });
        return res;
      }
    }
  } catch {
    if (snap) return snap;
  }

  return snap;
}
