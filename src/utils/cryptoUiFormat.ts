import { SimPrefillTarget } from '../types';
import { AiRefinedCase } from '../services/aiMarketResearch';

export const PRIME_COIN_META: Record<string, { ticker: string; name: string }> = {
  BTCUSDT: { ticker: 'BTC', name: 'Bitcoin' },
  SOLUSDT: { ticker: 'SOL', name: 'Solana' },
  XAUTUSDT: { ticker: 'XAUT', name: 'Tether Gold' },
  CLUSDT: { ticker: 'CRUDE', name: 'WTI Crude Oil' },
  ETHUSDT: { ticker: 'ETH', name: 'Ethereum' },
  ZECUSDT: { ticker: 'ZEC', name: 'Zcash' },
};

export function fmtUsdCompact(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function fmtSignedPct(v: number | null | undefined, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

export function buildAiCaseSimPrefill(
  symbol: string,
  fallbackMarkPrice: number,
  aiCase: AiRefinedCase
): SimPrefillTarget {
  const entry = aiCase.entryPrice > 0 ? aiCase.entryPrice : fallbackMarkPrice;
  const isLong = aiCase.side === 'LONG';
  const sl =
    aiCase.stopLoss > 0
      ? aiCase.stopLoss
      : isLong
        ? Number((entry * 0.985).toPrecision(6))
        : Number((entry * 1.015).toPrecision(6));
  const tp =
    aiCase.target1 > 0
      ? aiCase.target1
      : isLong
        ? Number((entry * 1.028).toPrecision(6))
        : Number((entry * 0.972).toPrecision(6));

  return {
    sym: symbol,
    src: 'bn',
    side: aiCase.side,
    entryPrice: entry,
    stopLoss: sl,
    takeProfit: tp,
    mode: 'levels',
  };
}
