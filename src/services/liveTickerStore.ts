import { useSyncExternalStore } from 'react';
import { FastInfoRow, SymbolSource } from '../types';
import { subscribeMiniTickers } from './binanceWs';
import {
  BreakoutStatus,
  TV_MONITORED_TICKERS,
  TickerCategory,
  TickerMarketStatus,
  TvTickerData,
  classifyBreakoutStatus,
  fetchTradingViewTickerData,
  getTickerMarketStatus,
} from './tradingViewTicker';
import { evaluateIndiaPerspective } from '../utils/indiaMacroLens';
import { fmtAdaptivePrice, readStorageString, writeStorageString } from '../utils/format';
import { isPreferredAlertSymbol, normalizeAlarmSymbol } from '../utils/alertDedupe';
import {
  NearBreakoutStripItem,
  PREFERRED_CRYPTO_MINI_SPECS,
  buildPreferredNearBreakouts,
} from '../utils/nearBreakoutStrip';

export interface SnapshotState {
  rows: FastInfoRow[];
  at: number;
  meta: {
    generatedEpoch: number | null;
    fetchedNow: number;
    fromCache: number;
    failed: number;
    live: number;
    symbols: number;
    groups: string;
  } | null;
  error: string;
  loading: boolean;
}

export type RefreshInterval = 60 | 120 | 300 | 600;

export interface LiveTickerStoreSnapshot {
  tickerMap: Record<string, TvTickerData>;
  extraCryptoMap: Record<string, TvTickerData>;
  loading: boolean;
  lastFetchedAt: number;
  refreshInterval: RefreshInterval;
  nextRefreshAt: number;
  statusMsg: string;
  clockMin: number;
  indiaLens: boolean;
  itemsByCategory: Record<TickerCategory | 'special', TvTickerData[]>;
  marketStatusByTicker: Record<string, TickerMarketStatus>;
  nearBreakoutItems: NearBreakoutStripItem[];
}

type OnSnapshotCb = (snap: SnapshotState) => void;
type OnBreakoutAlertCb = (
  msg: string,
  meta?: { symbol: string; source: SymbolSource; isUpdate?: boolean }
) => void;

const fmtTickerPrice = (p: number): string => fmtAdaptivePrice(p);
const CRYPTO_SPECS = TV_MONITORED_TICKERS.filter((s) => s.chartSrc === 'bn');

function computeItemsByCategory(
  tickerMap: Record<string, TvTickerData>
): Record<TickerCategory | 'special', TvTickerData[]> {
  const cats: Record<TickerCategory | 'special', TvTickerData[]> = {
    special: [],
    indices: [],
    futures: [],
    crypto: [],
    commodities: [],
    forex: [],
  };

  TV_MONITORED_TICKERS.forEach((spec) => {
    const item = tickerMap[spec.tvTicker] || {
      ...spec,
      price: 0,
      open: 0,
      high: 0,
      low: 0,
      chgPct: 0,
      chgAbs: 0,
      status: 'RANGE' as BreakoutStatus,
      updatedAt: 0,
    };

    cats[spec.category].push(item);

    if (spec.isSpecialWatch || item.status === 'BO_UP' || item.status === 'BO_DN') {
      if (!cats.special.some((x) => x.tvTicker === item.tvTicker)) {
        cats.special.push(item);
      }
    }
  });

  return cats;
}

function computeMarketStatusByTicker(clockMin: number): Record<string, TickerMarketStatus> {
  const now = new Date(clockMin * 60000);
  const map: Record<string, TickerMarketStatus> = {};
  TV_MONITORED_TICKERS.forEach((spec) => {
    map[spec.tvTicker] = getTickerMarketStatus(spec, now);
  });
  return map;
}

let state: LiveTickerStoreSnapshot = (() => {
  const tickerMap: Record<string, TvTickerData> = {};
  const extraCryptoMap: Record<string, TvTickerData> = {};
  const clockMin = Math.floor(Date.now() / 60000);
  const indiaLens =
    typeof window !== 'undefined' ? readStorageString('cd-india-lens-v1', '1') !== '0' : true;
  const itemsByCategory = computeItemsByCategory(tickerMap);
  const marketStatusByTicker = computeMarketStatusByTicker(clockMin);
  const nearBreakoutItems = buildPreferredNearBreakouts({
    tickerMap,
    extraCryptoMap,
    marketStatusByTicker,
    indiaLens,
  });

  return {
    tickerMap,
    extraCryptoMap,
    loading: true,
    lastFetchedAt: 0,
    refreshInterval: 120,
    nextRefreshAt: Date.now() + 120_000,
    statusMsg: 'TradingView Live',
    clockMin,
    indiaLens,
    itemsByCategory,
    marketStatusByTicker,
    nearBreakoutItems,
  };
})();

const storeListeners = new Set<() => void>();
const prevStatuses = new Map<string, { status: BreakoutStatus; lastAlertPct: number }>();

let onSnapshotRef: OnSnapshotCb | undefined;
let onBreakoutAlertRef: OnBreakoutAlertCb | undefined;
let started = false;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let clockTimer: ReturnType<typeof setInterval> | null = null;
let unsubMini: (() => void) | null = null;
let visibilityAttached = false;

function emitStoreChange() {
  for (const l of storeListeners) {
    try {
      l();
    } catch {
      // isolate subscriber errors
    }
  }
}

function updateState(patch: Partial<LiveTickerStoreSnapshot>) {
  const nextTickerMap = patch.tickerMap ?? state.tickerMap;
  const nextExtraMap = patch.extraCryptoMap ?? state.extraCryptoMap;
  const nextClockMin = patch.clockMin ?? state.clockMin;
  const nextIndiaLens = patch.indiaLens ?? state.indiaLens;

  const tickerChanged = patch.tickerMap !== undefined;
  const extraChanged = patch.extraCryptoMap !== undefined;
  const clockChanged = patch.clockMin !== undefined;
  const lensChanged = patch.indiaLens !== undefined;

  const itemsByCategory = tickerChanged ? computeItemsByCategory(nextTickerMap) : state.itemsByCategory;
  const marketStatusByTicker = clockChanged
    ? computeMarketStatusByTicker(nextClockMin)
    : state.marketStatusByTicker;
  const nearBreakoutItems =
    tickerChanged || extraChanged || clockChanged || lensChanged
      ? buildPreferredNearBreakouts({
          tickerMap: nextTickerMap,
          extraCryptoMap: nextExtraMap,
          marketStatusByTicker,
          indiaLens: nextIndiaLens,
        })
      : state.nearBreakoutItems;

  state = {
    ...state,
    ...patch,
    itemsByCategory,
    marketStatusByTicker,
    nearBreakoutItems,
  };
  emitStoreChange();
}

export async function refreshLiveTickerData(force = false): Promise<void> {
  try {
    updateState({ loading: true });
    const res = await fetchTradingViewTickerData(force);
    const count = Object.keys(res.data).length;

    if (count > 0) {
      const nextTickerMap: Record<string, TvTickerData> = { ...state.tickerMap };
      for (const [k, item] of Object.entries(res.data)) {
        const existing = state.tickerMap[k];
        if (existing && existing.price > 0 && existing.updatedAt > res.at && item.category === 'crypto') {
          continue;
        }
        nextTickerMap[k] = item;
      }

      updateState({
        tickerMap: nextTickerMap,
        lastFetchedAt: res.at,
        statusMsg: 'TradingView Live',
        loading: false,
      });
    } else {
      updateState({
        statusMsg: 'WS Live · Scanner retrying',
        loading: false,
      });
    }

    onSnapshotRef?.({
      rows: res.rows,
      at: res.at,
      meta: {
        generatedEpoch: res.at,
        fetchedNow: res.rows.length,
        fromCache: 0,
        failed: 0,
        live: res.rows.length,
        symbols: res.rows.length,
        groups: 'global,futures,crypto,commodity,forex',
      },
      error: '',
      loading: false,
    });

    Object.values(res.data).forEach((item) => {
      const symKey = normalizeAlarmSymbol(item.chartSym || item.code) || item.tvTicker;
      const isPreferred = isPreferredAlertSymbol(item.chartSym || item.code);
      const prevRec = prevStatuses.get(symKey);
      const isAlertStatus = item.status === 'BO_UP' || item.status === 'BO_DN';
      const newlyEntered = Boolean(
        isPreferred && prevRec && prevRec.status !== item.status && isAlertStatus
      );
      const significantUpdate = Boolean(
        isPreferred &&
          prevRec &&
          prevRec.status === item.status &&
          isAlertStatus &&
          Math.abs(item.chgPct - prevRec.lastAlertPct) >= 0.75
      );

      if (newlyEntered || significantUpdate) {
        const persp = evaluateIndiaPerspective(item.chartSym || item.code, item.chgPct, true);
        let actionWord = item.status === 'BO_UP' ? 'BREAKOUT ↑' : 'BREAKDOWN ↓';
        if (persp.isInvertedForIndia) {
          const isDollarSym =
            item.chartSym === 'USDINR=X' ||
            item.chartSym === 'DX-Y.NYB' ||
            item.chartSym === 'USDJPY=X' ||
            item.code === 'DXY' ||
            item.code === 'USD/INR' ||
            item.code === 'USD/JPY';
          if (persp.sentiment === 'positive') {
            actionWord = isDollarSym ? 'DOLLAR FALL → INR ▲' : 'INDIA TAILWIND ▲';
          } else if (persp.sentiment === 'negative') {
            actionWord = isDollarSym ? 'DOLLAR UP → INR ▼' : 'INDIA HEADWIND ▼';
          }
        }
        onBreakoutAlertRef?.(
          `${item.code} (${item.name}) ${actionWord} at ${fmtTickerPrice(item.price)} (${item.chgPct >= 0 ? '+' : ''}${item.chgPct.toFixed(2)}%)`,
          {
            symbol: item.chartSym,
            source: item.chartSrc,
            isUpdate: significantUpdate,
          }
        );
        prevStatuses.set(symKey, {
          status: item.status,
          lastAlertPct: item.chgPct,
        });
      } else if (!prevRec) {
        prevStatuses.set(symKey, {
          status: item.status,
          lastAlertPct: item.chgPct,
        });
      }
    });
  } catch {
    updateState({ statusMsg: 'Using cached quotes', loading: false });
  }
}

function resetPollTimer(intervalSec: RefreshInterval) {
  if (pollTimer) clearInterval(pollTimer);
  const nextRefreshAt = Date.now() + intervalSec * 1000;
  updateState({ nextRefreshAt });

  pollTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    updateState({ nextRefreshAt: Date.now() + intervalSec * 1000 });
    refreshLiveTickerData(false);
  }, intervalSec * 1000);
}

export function setLiveTickerRefreshInterval(sec: RefreshInterval) {
  updateState({ refreshInterval: sec });
  if (started) resetPollTimer(sec);
}

export function triggerManualLiveTickerRefresh() {
  updateState({ nextRefreshAt: Date.now() + state.refreshInterval * 1000 });
  refreshLiveTickerData(true);
}

export function toggleLiveTickerIndiaLens() {
  const next = !state.indiaLens;
  writeStorageString('cd-india-lens-v1', next ? '1' : '0');
  updateState({ indiaLens: next });
}

const handleVisibilityChange = () => {
  if (
    typeof document !== 'undefined' &&
    !document.hidden &&
    Date.now() - state.lastFetchedAt > state.refreshInterval * 1000
  ) {
    updateState({ nextRefreshAt: Date.now() + state.refreshInterval * 1000 });
    refreshLiveTickerData(false);
  }
};

export function configureLiveTickerCallbacks(cbs: {
  onSnapshot?: OnSnapshotCb;
  onBreakoutAlert?: OnBreakoutAlertCb;
}) {
  onSnapshotRef = cbs.onSnapshot;
  onBreakoutAlertRef = cbs.onBreakoutAlert;
}

export function startLiveTickerFeed(): () => void {
  if (started) {
    return () => {};
  }
  started = true;

  refreshLiveTickerData(false);
  resetPollTimer(state.refreshInterval);

  if (typeof document !== 'undefined' && !visibilityAttached) {
    document.addEventListener('visibilitychange', handleVisibilityChange);
    visibilityAttached = true;
  }

  clockTimer = setInterval(() => {
    if (typeof document !== 'undefined' && !document.hidden) {
      updateState({ clockMin: Math.floor(Date.now() / 60000) });
    }
  }, 30_000);

  unsubMini = subscribeMiniTickers((snap) => {
    if (typeof document !== 'undefined' && document.hidden) return;

    let mainDirty = false;
    const mainPatch: Record<string, TvTickerData> = {};

    CRYPTO_SPECS.forEach((spec) => {
      const t = snap.get(spec.chartSym, 'spot');
      if (!t) return;
      const current: TvTickerData = state.tickerMap[spec.tvTicker] || {
        ...spec,
        price: 0,
        open: t.open24h || t.price,
        high: t.high24h || t.price,
        low: t.low24h || t.price,
        chgPct: t.chgPct24h,
        chgAbs: t.price - t.open24h,
        status: 'RANGE',
        updatedAt: 0,
      };

      const relDiff =
        current.price > 0
          ? Math.abs(current.price - t.price) / Math.max(1e-9, current.price)
          : 1;
      const pctDiff = Math.abs((current.chgPct || 0) - (t.chgPct24h || 0));
      if (relDiff > 1e-5 || pctDiff >= 0.01) {
        const chgPct = t.chgPct24h;
        const chgAbs = t.price - t.open24h;
        const { status, detail } = classifyBreakoutStatus(
          t.price,
          t.high24h,
          t.low24h,
          chgPct,
          current.threshold || 3.5,
          current.hi52,
          current.lo52
        );
        mainPatch[spec.tvTicker] = {
          ...current,
          price: t.price,
          high: Math.max(current.high, t.high24h),
          low: Math.min(current.low || t.low24h, t.low24h),
          chgPct,
          chgAbs,
          status,
          statusDetail: detail,
          updatedAt: Date.now(),
        };
        mainDirty = true;
      }
    });

    let extraDirty = false;
    const extraPatch: Record<string, TvTickerData> = {};

    for (const spec of PREFERRED_CRYPTO_MINI_SPECS) {
      const t = snap.get(spec.chartSym, spec.market);
      if (!t) continue;
      const current = state.extraCryptoMap[spec.tvTicker];
      const relDiff =
        current && current.price > 0
          ? Math.abs(current.price - t.price) / Math.max(1e-9, current.price)
          : 1;
      const pctDiff = current ? Math.abs((current.chgPct || 0) - (t.chgPct24h || 0)) : 1;
      if (relDiff > 2e-4 || pctDiff >= 0.03) {
        const chgPct = t.chgPct24h;
        const { status, detail } = classifyBreakoutStatus(
          t.price,
          t.high24h,
          t.low24h,
          chgPct,
          spec.threshold
        );
        extraPatch[spec.tvTicker] = {
          tvTicker: spec.tvTicker,
          name: spec.name,
          code: spec.code,
          category: spec.category,
          chartSym: spec.chartSym,
          chartSrc: 'bn',
          threshold: spec.threshold,
          price: t.price,
          open: t.open24h || t.price,
          high: t.high24h || t.price,
          low: t.low24h || t.price,
          chgPct,
          chgAbs: t.price - t.open24h,
          status,
          statusDetail: detail,
          updatedAt: Date.now(),
        };
        extraDirty = true;
      }
    }

    if (mainDirty || extraDirty) {
      updateState({
        ...(mainDirty ? { tickerMap: { ...state.tickerMap, ...mainPatch } } : {}),
        ...(extraDirty ? { extraCryptoMap: { ...state.extraCryptoMap, ...extraPatch } } : {}),
      });
    }
  });

  return () => {
    started = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (clockTimer) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
    if (unsubMini) {
      unsubMini();
      unsubMini = null;
    }
    if (typeof document !== 'undefined' && visibilityAttached) {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      visibilityAttached = false;
    }
  };
}

function subscribeStore(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

function getStoreSnapshot(): LiveTickerStoreSnapshot {
  return state;
}

export function useLiveTickerStore(): LiveTickerStoreSnapshot {
  return useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);
}
