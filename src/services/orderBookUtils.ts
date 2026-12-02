import { OrderBookGrouped, OrderBookRaw } from '../types';
import { istStamp } from '../utils/format';

export function groupOrderBook(book: OrderBookRaw | null, obStep: number): OrderBookGrouped | null {
  if (!book || !book.bids.length || !book.asks.length) return null;
  const st = obStep || 1;
  const mid = (book.bids[0][0] + book.asks[0][0]) / 2;
  const NEAR = 0.005 * mid;
  const stepAt = (p: number) => (Math.abs(p - mid) <= NEAR ? st : st * 10);
  const agg = (arr: [number, number][], isBid: boolean) => {
    const m = new Map<number, number>();
    for (const [p, q] of arr) {
      const s = stepAt(p);
      const k = Number(((isBid ? Math.floor(p / s + 1e-9) : Math.ceil(p / s - 1e-9)) * s).toFixed(8));
      m.set(k, (m.get(k) || 0) + q);
    }
    return [...m.entries()]
      .map(([p, q]) => ({ p, q }))
      .sort((x, y) => (isBid ? y.p - x.p : x.p - y.p));
  };
  const bids = agg(book.bids, true);
  const asks = agg(book.asks, false);
  const best = (arr: { p: number; q: number }[]) => arr.reduce<{ p: number; q: number } | null>((m, x) => (!m || x.q > m.q ? x : m), null);
  return { bids, asks, maxBid: best(bids), maxAsk: best(asks) };
}

export function formatObStatus(bidsLen: number, asksLen: number, obAt: number) {
  return `LIVE · snapshot + diff updates · ${bidsLen.toLocaleString()} bid / ${asksLen.toLocaleString()} ask levels · refresh 5m · ${istStamp(obAt)}`;
}
