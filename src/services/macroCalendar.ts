import { useCallback, useEffect, useState } from 'react';
import { ForexCalendarEvent, SymbolSource } from '../types';

const CACHE_TTL_MS = 5 * 60 * 1000;

let cachedEvents: ForexCalendarEvent[] = [];
let cachedAtMs = 0;
let inflightReq: Promise<ForexCalendarEvent[]> | null = null;
const listeners = new Set<(events: ForexCalendarEvent[]) => void>();

function notifyAll() {
  for (const cb of listeners) {
    cb(cachedEvents);
  }
}

export async function fetchForexCalendarEvents(force = false): Promise<ForexCalendarEvent[]> {
  const now = Date.now();
  if (!force && cachedEvents.length > 0 && now - cachedAtMs < CACHE_TTL_MS) {
    return cachedEvents;
  }
  if (!force && inflightReq) {
    return inflightReq;
  }

  inflightReq = (async () => {
    try {
      const res = await fetch(`/api/forex-calendar${force ? '?refresh=1' : ''}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json?.ok && Array.isArray(json.events)) {
        cachedEvents = (json.events as ForexCalendarEvent[])
          .filter((e) => Number.isFinite(e.epoch) && e.epoch > 0)
          .sort((a, b) => a.epoch - b.epoch);
        cachedAtMs = Date.now();
        notifyAll();
      }
      return cachedEvents;
    } catch {
      return cachedEvents;
    } finally {
      inflightReq = null;
    }
  })();

  return inflightReq;
}

export function useMacroCalendarEvents(enabled = true): {
  events: ForexCalendarEvent[];
  loading: boolean;
  refresh: () => Promise<void>;
} {
  const [events, setEvents] = useState<ForexCalendarEvent[]>(() => cachedEvents);
  const [loading, setLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!enabled) return;
    const onUpdate = (next: ForexCalendarEvent[]) => setEvents(next);
    listeners.add(onUpdate);
    let active = true;
    if (!cachedEvents.length || Date.now() - cachedAtMs >= CACHE_TTL_MS) {
      setLoading(true);
      fetchForexCalendarEvents(false)
        .then((list) => {
          if (active) setEvents(list);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      setEvents(cachedEvents);
    }

    const timer = window.setInterval(() => {
      fetchForexCalendarEvents(false).catch(() => undefined);
    }, CACHE_TTL_MS);

    return () => {
      active = false;
      listeners.delete(onUpdate);
      window.clearInterval(timer);
    };
  }, [enabled]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchForexCalendarEvents(true);
      setEvents(list);
    } finally {
      setLoading(false);
    }
  }, []);

  return { events, loading, refresh };
}

const VALID_MACRO_CCYS = new Set(['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'NZD', 'CHF', 'INR', 'CNY']);

export function getAssetMacroCurrencies(sym: string, src: SymbolSource): string[] {
  const clean = sym.trim().toUpperCase();

  // Direct Forex pairs like EURUSD=X or USDJPY=X
  if (clean.endsWith('=X') && clean.length >= 8) {
    const base = clean.slice(0, 3);
    const quote = clean.slice(3, 6);
    const list = [base, quote, 'USD'].filter((c) => VALID_MACRO_CCYS.has(c));
    return [...new Set(list)];
  }

  // Indian NSE equities & indices
  if (src === 'nse' || clean.endsWith('.NS') || clean.endsWith('.BO') || clean.startsWith('^NSE') || clean.startsWith('^BSESN')) {
    return ['INR', 'USD'];
  }

  // Regional exchange tickers
  if (clean.endsWith('.L')) return ['GBP', 'EUR', 'USD'];
  if (clean.endsWith('.T')) return ['JPY', 'USD'];
  if (clean.endsWith('.TO')) return ['CAD', 'USD'];
  if (clean.endsWith('.AX')) return ['AUD', 'USD'];
  if (clean.endsWith('.DE') || clean.endsWith('.PA') || clean.endsWith('.AS')) return ['EUR', 'USD'];
  if (clean.endsWith('.SW')) return ['CHF', 'EUR', 'USD'];

  // Crypto, US equities, Gold/Oil futures, Global indices: USD + major G4 spillover
  return ['USD', 'EUR', 'GBP', 'JPY'];
}

export function filterRelevantHighEvents(
  events: ForexCalendarEvent[],
  sym: string,
  src: SymbolSource,
  includeAllCurrencies = false
): ForexCalendarEvent[] {
  const highOnly = events.filter((e) => e.impact === 'High');
  if (includeAllCurrencies || !highOnly.length) return highOnly;

  const ccys = new Set(getAssetMacroCurrencies(sym, src));
  const matched = highOnly.filter((e) => ccys.has(String(e.country || '').toUpperCase()));
  return matched.length ? matched : highOnly;
}

export function formatMacroCountdown(targetMs: number, nowMs = Date.now()): string {
  const diff = targetMs - nowMs;
  if (diff <= 0) return 'Released';
  const totalMin = Math.floor(diff / 60000);
  if (totalMin < 1) return '<1m';
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remH = hours % 24;
    return remH > 0 ? `in ${days}d ${remH}h` : `in ${days}d`;
  }
  if (hours > 0) return mins > 0 ? `in ${hours}h ${mins}m` : `in ${hours}h`;
  return `in ${mins}m`;
}

export function findImminentHighEvents(
  events: ForexCalendarEvent[],
  sym: string,
  src: SymbolSource,
  nowMs = Date.now(),
  windowMinutes = 120
): {
  imminent: ForexCalendarEvent[];
  urgentCount: number;
  nextUpcoming: ForexCalendarEvent | null;
} {
  const relevant = filterRelevantHighEvents(events, sym, src);
  const upcoming = relevant.filter((e) => e.epoch > nowMs).sort((a, b) => a.epoch - b.epoch);
  const horizonMs = nowMs + windowMinutes * 60 * 1000;
  const urgentLimitMs = nowMs + 60 * 60 * 1000;
  const imminent = upcoming.filter((e) => e.epoch <= horizonMs);
  const urgentCount = imminent.filter((e) => e.epoch <= urgentLimitMs).length;
  return {
    imminent,
    urgentCount,
    nextUpcoming: upcoming[0] ?? null,
  };
}
