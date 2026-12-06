export interface LiveTrade {
  p: number; // trade price
  q: number; // trade quantity / volume
  t: number; // trade timestamp
  m: boolean; // isBuyerMaker: true = seller is taker (sell volume), false = buyer is taker (buy volume)
}

class CandleClusterStore {
  private tradesByCandle = new Map<number, LiveTrade[]>();
  private activeCandleTime = 0;
  private listeners = new Set<() => void>();

  public recordTrade(trade: LiveTrade, candleTime: number): void {
    if (!trade || !Number.isFinite(trade.p) || trade.p <= 0 || !Number.isFinite(trade.q) || trade.q <= 0) {
      return;
    }
    const cTime = candleTime || trade.t;
    if (cTime > this.activeCandleTime) {
      this.activeCandleTime = cTime;
      // Clean up older candles (keep up to 10 latest candles)
      if (this.tradesByCandle.size > 10) {
        const keys = Array.from(this.tradesByCandle.keys()).sort((a, b) => a - b);
        while (keys.length > 8) {
          const oldest = keys.shift();
          if (oldest != null) this.tradesByCandle.delete(oldest);
        }
      }
    }

    let list = this.tradesByCandle.get(cTime);
    if (!list) {
      list = [];
      this.tradesByCandle.set(cTime, list);
    }
    list.push(trade);
    if (list.length > 3000) {
      list.shift();
    }
    this.notify();
  }

  public getTradesForCandle(candleTime: number): LiveTrade[] {
    return this.tradesByCandle.get(candleTime) || [];
  }

  public subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private notify(): void {
    for (const cb of this.listeners) {
      try {
        cb();
      } catch {
        // ignore callback error
      }
    }
  }
}

export const candleClusterStore = new CandleClusterStore();
