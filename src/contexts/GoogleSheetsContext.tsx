import React, {
  ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { User } from 'firebase/auth';
import {
  FastInfoRow,
  PageSheetTable,
  SheetSyncConfig,
  SheetSyncDiffSummary,
  SheetSyncSnapshot,
  SheetTabInfo,
  ViewId,
} from '../types';
import { useAppData } from './AppDataContext';
import {
  clearGoogleAccessToken,
  getGoogleAccessToken,
  googleLogout,
  googleSignIn,
  initGoogleAuth,
} from '../services/googleAuth';
import {
  DEFAULT_POSITIONS_TAB,
  DEFAULT_WATCHLIST_TAB,
  GoogleAuthExpiredError,
  buildSyncSnapshot,
  computePageTableHash,
  computeSyncDiff,
  createCryptoSyncSpreadsheet,
  ensureRequiredTabsExist,
  extractSpreadsheetId,
  inspectSpreadsheet,
  isCryptoHolding,
  isCryptoSimTrade,
  pullFromGoogleSheet,
  pushActivePageTables,
  pushBackgroundMarketLogs,
  pushToGoogleSheet,
  verifySheetConnected,
} from '../services/googleSheetsSync';
import { VIEW_LABELS } from '../services/symbols';
import {
  GoogleSheetConfirmModal,
  SheetConfirmPayload,
} from '../components/GoogleSheetConfirmModal';
import { readStorageJson, writeStorageJson } from '../utils/format';

const LS_SHEET_CONFIG_KEY = 'cd-gsheets-config-v1';
const LS_SHEET_BASELINE_KEY = 'cd-gsheets-baseline-v1';
const AUTO_PAGE_SYNC_INTERVAL_MS = 60_000;

export type SheetConnectionStatus =
  | 'unlinked'
  | 'checking'
  | 'connected'
  | 'disconnected'
  | 'expired';

interface PendingSheetMutation {
  payload: SheetConfirmPayload;
  execute: (token: string) => Promise<void>;
}

interface GoogleSheetsContextValue {
  user: User | null;
  needsAuth: boolean;
  isSigningIn: boolean;
  isSyncing: boolean;
  config: SheetSyncConfig | null;
  tabs: SheetTabInfo[];
  lastError: string | null;
  lastNotice: string | null;
  diffSummary: SheetSyncDiffSummary;
  hasPendingPush: boolean;
  activePage: ViewId;
  setActivePage: (page: ViewId) => void;
  publishPageTables: (pageId: ViewId, tables: PageSheetTable[]) => void;
  activePageSummary: { tabNames: string[]; totalRows: number };
  sheetStatus: SheetConnectionStatus;
  autoPageSyncActive: boolean;
  lastPageSyncAtMs: number | null;
  lastPageSyncInfo: string | null;
  checkSheetStatus: () => Promise<boolean>;
  requestSaveActivePageNow: () => void;
  requestEnableAutoPageSync: () => void;
  disableAutoPageSync: () => void;
  signIn: () => Promise<boolean>;
  signOut: () => Promise<void>;
  requestCreateSpreadsheet: (customTitle?: string) => void;
  connectExistingSpreadsheet: (urlOrId: string) => Promise<void>;
  requestAddStandardTabs: () => void;
  updateTabMapping: (positionsTab: string, watchlistTab: string) => void;
  setAutoPullEnabled: (enabled: boolean) => void;
  pullNow: (opts?: { silent?: boolean; forceOverwrite?: boolean }) => Promise<void>;
  pushMarketLogsNow: (snapshotRows: FastInfoRow[]) => Promise<void>;
  requestPushNow: () => void;
  disconnectSpreadsheet: () => void;
  clearNotice: () => void;
}

const GoogleSheetsContext = createContext<GoogleSheetsContextValue | null>(null);

export const GoogleSheetsProvider: React.FC<{ children: ReactNode; snapshotRows?: FastInfoRow[] }> = ({
  children,
}) => {
  const { holdings, simTrades, watchlist, applySheetSyncPull } = useAppData();

  const [user, setUser] = useState<User | null>(null);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [tabs, setTabs] = useState<SheetTabInfo[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastNotice, setLastNotice] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingSheetMutation | null>(null);

  const [activePage, setActivePageState] = useState<ViewId>('chart');
  const [sheetStatus, setSheetStatus] = useState<SheetConnectionStatus>('unlinked');
  const [autoSyncConfirmedInSession, setAutoSyncConfirmedInSession] = useState(false);
  const [activePageSummary, setActivePageSummary] = useState<{
    tabNames: string[];
    totalRows: number;
  }>({ tabNames: [], totalRows: 0 });
  const [lastPageSyncAtMs, setLastPageSyncAtMs] = useState<number | null>(null);
  const [lastPageSyncInfo, setLastPageSyncInfo] = useState<string | null>(null);

  const [config, setConfig] = useState<SheetSyncConfig | null>(() => {
    const raw = readStorageJson<SheetSyncConfig | null>(LS_SHEET_CONFIG_KEY, null);
    return raw && raw.spreadsheetId ? raw : null;
  });

  const [baseline, setBaseline] = useState<SheetSyncSnapshot | null>(() =>
    readStorageJson<SheetSyncSnapshot | null>(LS_SHEET_BASELINE_KEY, null)
  );

  const persistConfig = useCallback((next: SheetSyncConfig | null) => {
    setConfig(next);
    if (next) writeStorageJson(LS_SHEET_CONFIG_KEY, next);
    else {
      try {
        localStorage.removeItem(LS_SHEET_CONFIG_KEY);
      } catch {
        // ignore
      }
    }
  }, []);

  const persistBaseline = useCallback((next: SheetSyncSnapshot | null) => {
    setBaseline(next);
    if (next) writeStorageJson(LS_SHEET_BASELINE_KEY, next);
    else {
      try {
        localStorage.removeItem(LS_SHEET_BASELINE_KEY);
      } catch {
        // ignore
      }
    }
  }, []);

  const currentSnapshot = useMemo(
    () => buildSyncSnapshot(holdings, simTrades, watchlist),
    [holdings, simTrades, watchlist]
  );

  const diffSummary = useMemo(
    () => computeSyncDiff(baseline, currentSnapshot),
    [baseline, currentSnapshot]
  );

  const hasPendingPush = Boolean(config && baseline && diffSummary.totalChanges > 0);

  const isSyncingRef = useRef(false);
  const configRef = useRef(config);
  configRef.current = config;
  const baselineRef = useRef(baseline);
  baselineRef.current = baseline;
  const hasPendingPushRef = useRef(hasPendingPush);
  hasPendingPushRef.current = hasPendingPush;

  useEffect(() => {
    const unsub = initGoogleAuth(
      (u) => {
        setUser(u);
        setNeedsAuth(false);
        setLastError(null);
      },
      (u) => {
        setUser(u);
        setNeedsAuth(true);
      }
    );
    return unsub;
  }, []);

  const handleAuthError = useCallback((err: unknown): string => {
    if (err instanceof GoogleAuthExpiredError) {
      clearGoogleAccessToken();
      setNeedsAuth(true);
      return err.message;
    }
    return err instanceof Error ? err.message : 'Google Sheets operation failed';
  }, []);

  const ensureToken = useCallback(async (): Promise<string | null> => {
    const existing = getGoogleAccessToken();
    if (existing) return existing;
    setNeedsAuth(true);
    setLastError('Please sign in with Google to authorize spreadsheet access.');
    return null;
  }, []);

  const signIn = useCallback(async (): Promise<boolean> => {
    setIsSigningIn(true);
    setLastError(null);
    try {
      const res = await googleSignIn();
      setUser(res.user);
      setNeedsAuth(false);
      setLastNotice(`Signed in as ${res.user.email || res.user.displayName || 'Google User'}`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed';
      setLastError(msg);
      return false;
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    await googleLogout();
    setUser(null);
    setNeedsAuth(true);
    setTabs([]);
    setAutoSyncConfirmedInSession(false);
    setSheetStatus(configRef.current?.spreadsheetId ? 'expired' : 'unlinked');
    setLastNotice('Signed out of Google Sheets.');
  }, []);

  // Inspect spreadsheet tabs & live connection status when signed in with a linked sheet
  useEffect(() => {
    if (!config?.spreadsheetId) {
      setSheetStatus('unlinked');
      return;
    }
    if (needsAuth) {
      setSheetStatus('expired');
      return;
    }
    const token = getGoogleAccessToken();
    if (!token) {
      setSheetStatus('expired');
      return;
    }

    let cancelled = false;
    setSheetStatus('checking');
    inspectSpreadsheet(token, config.spreadsheetId)
      .then((info) => {
        if (cancelled) return;
        setTabs(info.tabs);
        setSheetStatus('connected');
        if (info.title !== config.spreadsheetTitle || info.spreadsheetUrl !== config.spreadsheetUrl) {
          persistConfig({
            ...config,
            spreadsheetTitle: info.title,
            spreadsheetUrl: info.spreadsheetUrl,
          });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = handleAuthError(err);
        setSheetStatus(err instanceof GoogleAuthExpiredError ? 'expired' : 'disconnected');
        setLastError(msg);
      });

    return () => {
      cancelled = true;
    };
  }, [needsAuth, config?.spreadsheetId]); // eslint-disable-line react-hooks/exhaustive-deps

  const pullNow = useCallback(
    async (opts?: { silent?: boolean; forceOverwrite?: boolean }) => {
      const activeCfg = configRef.current;
      if (!activeCfg || isSyncingRef.current) return;
      const token = getGoogleAccessToken();
      if (!token) {
        if (!opts?.silent) {
          setNeedsAuth(true);
          setLastError('Sign in with Google first to pull from your spreadsheet.');
        }
        return;
      }

      if (opts?.silent && hasPendingPushRef.current && !opts?.forceOverwrite) {
        return;
      }

      isSyncingRef.current = true;
      if (!opts?.silent) setIsSyncing(true);
      try {
        const pulled = await pullFromGoogleSheet(
          token,
          activeCfg.spreadsheetId,
          activeCfg.positionsTab,
          activeCfg.watchlistTab
        );

        const nextSnapshot = buildSyncSnapshot(
          pulled.cryptoHoldings,
          pulled.cryptoSimTrades,
          pulled.watchlist
        );

        const prevBase = baselineRef.current;
        const changedFromBaseline =
          !prevBase ||
          prevBase.positionsHash !== nextSnapshot.positionsHash ||
          prevBase.watchlistHash !== nextSnapshot.watchlistHash;

        if (changedFromBaseline || opts?.forceOverwrite) {
          applySheetSyncPull({
            cryptoHoldings: pulled.cryptoHoldings,
            cryptoSimTrades: pulled.cryptoSimTrades,
            watchlist: pulled.watchlist,
          });
          persistBaseline(nextSnapshot);
          persistConfig({
            ...activeCfg,
            lastSyncedAtMs: Date.now(),
            lastSyncDirection: 'pull',
          });
          setLastNotice(
            `Pulled from Google Sheet: ${
              pulled.cryptoHoldings.length + pulled.cryptoSimTrades.length
            } crypto position(s), ${pulled.watchlist.length} watchlist symbol(s).`
          );
        } else if (!opts?.silent) {
          persistConfig({
            ...activeCfg,
            lastSyncedAtMs: Date.now(),
            lastSyncDirection: 'pull',
          });
          setLastNotice('Google Sheet is already up to date with your web app.');
        }
        setLastError(null);
      } catch (err) {
        const msg = handleAuthError(err);
        if (!opts?.silent || err instanceof GoogleAuthExpiredError) {
          setLastError(msg);
        }
      } finally {
        isSyncingRef.current = false;
        setIsSyncing(false);
      }
    },
    [applySheetSyncPull, handleAuthError, persistBaseline, persistConfig]
  );

  // Auto-pull background polling & window focus sync (Sheet -> Web App)
  useEffect(() => {
    if (needsAuth || !config?.spreadsheetId || !config.autoPullEnabled) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pullNow({ silent: true });
      }
    }, 20000);

    const onFocus = () => {
      void pullNow({ silent: true });
    };
    window.addEventListener('focus', onFocus);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [needsAuth, config?.spreadsheetId, config?.autoPullEnabled, pullNow]);

  const requestCreateSpreadsheet = useCallback(
    async (customTitle?: string) => {
      const token = await ensureToken();
      if (!token) return;

      const title =
        customTitle?.trim() || 'TrackerDesk Crypto Positions & Watchlist';
      const posCount =
        holdings.filter(isCryptoHolding).length + simTrades.filter(isCryptoSimTrade).length;
      const wlCount = watchlist.length;

      setPendingConfirm({
        payload: {
          kind: 'create',
          title: 'Create New Google Sheet?',
          description:
            'This will create a new spreadsheet in your Google Drive with structured tabs for your crypto positions and watchlist symbols.',
          spreadsheetTitle: title,
          targetTabs: ['Overview', DEFAULT_POSITIONS_TAB, DEFAULT_WATCHLIST_TAB],
          positionsCount: posCount,
          watchlistCount: wlCount,
          confirmLabel: 'Create Google Sheet',
        },
        execute: async (freshToken) => {
          const created = await createCryptoSyncSpreadsheet(
            freshToken,
            title,
            holdings,
            simTrades,
            watchlist
          );
          setTabs(created.tabs);
          persistConfig({
            spreadsheetId: created.spreadsheetId,
            spreadsheetTitle: created.title,
            spreadsheetUrl: created.spreadsheetUrl,
            positionsTab: created.positionsTab,
            watchlistTab: created.watchlistTab,
            autoPullEnabled: true,
            lastSyncedAtMs: Date.now(),
            lastSyncDirection: 'create',
          });
          persistBaseline(buildSyncSnapshot(holdings, simTrades, watchlist));
          setLastNotice(`Created & linked Google Sheet "${created.title}".`);
        },
      });
    },
    [ensureToken, holdings, simTrades, watchlist, persistConfig, persistBaseline]
  );

  const connectExistingSpreadsheet = useCallback(
    async (urlOrId: string) => {
      const token = await ensureToken();
      if (!token) return;

      const spreadsheetId = extractSpreadsheetId(urlOrId);
      if (!spreadsheetId) {
        setLastError('Enter a valid Google Sheets URL or Spreadsheet ID.');
        return;
      }

      setIsSyncing(true);
      setLastError(null);
      try {
        const info = await inspectSpreadsheet(token, spreadsheetId);
        setTabs(info.tabs);
        const nextConfig: SheetSyncConfig = {
          spreadsheetId: info.spreadsheetId,
          spreadsheetTitle: info.title,
          spreadsheetUrl: info.spreadsheetUrl,
          positionsTab: info.suggestedPositionsTab,
          watchlistTab: info.suggestedWatchlistTab,
          autoPullEnabled: true,
          lastSyncedAtMs: undefined,
        };
        persistConfig(nextConfig);
        configRef.current = nextConfig;
        persistBaseline(null);

        // Immediately perform a non-mutating Pull from the connected sheet
        const pulled = await pullFromGoogleSheet(
          token,
          info.spreadsheetId,
          info.suggestedPositionsTab,
          info.suggestedWatchlistTab
        );
        if (pulled.cryptoHoldings.length || pulled.cryptoSimTrades.length || pulled.watchlist.length) {
          applySheetSyncPull({
            cryptoHoldings: pulled.cryptoHoldings,
            cryptoSimTrades: pulled.cryptoSimTrades,
            watchlist: pulled.watchlist,
          });
          persistBaseline(
            buildSyncSnapshot(
              pulled.cryptoHoldings,
              pulled.cryptoSimTrades,
              pulled.watchlist
            )
          );
          persistConfig({
            ...nextConfig,
            lastSyncedAtMs: Date.now(),
            lastSyncDirection: 'pull',
          });
          setLastNotice(
            `Connected "${info.title}" and imported ${
              pulled.cryptoHoldings.length + pulled.cryptoSimTrades.length
            } position(s) & ${pulled.watchlist.length} watchlist symbol(s).`
          );
        } else {
          persistBaseline(buildSyncSnapshot(holdings, simTrades, watchlist));
          setLastNotice(
            `Connected "${info.title}". Verify tab mapping below or click Push to write your symbols.`
          );
        }
      } catch (err) {
        setLastError(handleAuthError(err));
      } finally {
        setIsSyncing(false);
      }
    },
    [
      ensureToken,
      persistConfig,
      persistBaseline,
      applySheetSyncPull,
      holdings,
      simTrades,
      watchlist,
      handleAuthError,
    ]
  );

  const requestAddStandardTabs = useCallback(async () => {
    const activeCfg = configRef.current;
    if (!activeCfg) return;
    const token = await ensureToken();
    if (!token) return;

    const posCount =
      holdings.filter(isCryptoHolding).length + simTrades.filter(isCryptoSimTrade).length;
    const wlCount = watchlist.length;

    setPendingConfirm({
      payload: {
        kind: 'create_tabs',
        title: 'Create & Populate Sync Tabs?',
        description:
          'This will add any missing "Crypto Positions" and "Watchlist" tabs to the linked Google Sheet and write your current records.',
        spreadsheetTitle: activeCfg.spreadsheetTitle,
        targetTabs: [DEFAULT_POSITIONS_TAB, DEFAULT_WATCHLIST_TAB],
        positionsCount: posCount,
        watchlistCount: wlCount,
        confirmLabel: 'Create Tabs & Write Data',
      },
      execute: async (freshToken) => {
        const updatedTabs = await ensureRequiredTabsExist(
          freshToken,
          activeCfg.spreadsheetId,
          tabs,
          [DEFAULT_POSITIONS_TAB, DEFAULT_WATCHLIST_TAB]
        );
        setTabs(updatedTabs);
        await pushToGoogleSheet(
          freshToken,
          activeCfg.spreadsheetId,
          DEFAULT_POSITIONS_TAB,
          DEFAULT_WATCHLIST_TAB,
          holdings,
          simTrades,
          watchlist,
          updatedTabs.map((t) => t.title)
        );
        persistConfig({
          ...activeCfg,
          positionsTab: DEFAULT_POSITIONS_TAB,
          watchlistTab: DEFAULT_WATCHLIST_TAB,
          lastSyncedAtMs: Date.now(),
          lastSyncDirection: 'push',
        });
        persistBaseline(buildSyncSnapshot(holdings, simTrades, watchlist));
        setLastNotice(
          `Added & populated "${DEFAULT_POSITIONS_TAB}" and "${DEFAULT_WATCHLIST_TAB}" in "${activeCfg.spreadsheetTitle}".`
        );
      },
    });
  }, [ensureToken, holdings, simTrades, watchlist, tabs, persistConfig, persistBaseline]);

  const requestPushNow = useCallback(async () => {
    const activeCfg = configRef.current;
    if (!activeCfg) return;
    const token = await ensureToken();
    if (!token) return;

    const posCount =
      holdings.filter(isCryptoHolding).length + simTrades.filter(isCryptoSimTrade).length;
    const wlCount = watchlist.length;

    setPendingConfirm({
      payload: {
        kind: 'push',
        title: 'Update Google Sheet with Web App Data?',
        description:
          'Please confirm writing your current Crypto Positions and Watchlist symbols to the connected Google Sheet tabs.',
        spreadsheetTitle: activeCfg.spreadsheetTitle,
        targetTabs: [activeCfg.positionsTab, activeCfg.watchlistTab].filter(Boolean),
        positionsCount: posCount,
        watchlistCount: wlCount,
        diff: diffSummary,
        confirmLabel: 'Confirm & Update Sheet',
      },
      execute: async (freshToken) => {
        await pushToGoogleSheet(
          freshToken,
          activeCfg.spreadsheetId,
          activeCfg.positionsTab,
          activeCfg.watchlistTab,
          holdings,
          simTrades,
          watchlist,
          tabs.map((t) => t.title)
        );
        persistConfig({
          ...activeCfg,
          lastSyncedAtMs: Date.now(),
          lastSyncDirection: 'push',
        });
        persistBaseline(buildSyncSnapshot(holdings, simTrades, watchlist));
        setLastNotice(`Updated "${activeCfg.spreadsheetTitle}" from web app.`);
      },
    });
  }, [
    ensureToken,
    holdings,
    simTrades,
    watchlist,
    diffSummary,
    tabs,
    persistConfig,
    persistBaseline,
  ]);

  const handleConfirmExecute = useCallback(async () => {
    if (!pendingConfirm) return;
    const token = await ensureToken();
    if (!token) {
      setPendingConfirm(null);
      return;
    }

    setIsSyncing(true);
    setLastError(null);
    try {
      await pendingConfirm.execute(token);
      setPendingConfirm(null);
    } catch (err) {
      setLastError(handleAuthError(err));
      setPendingConfirm(null);
    } finally {
      setIsSyncing(false);
    }
  }, [pendingConfirm, ensureToken, handleAuthError]);

  const updateTabMapping = useCallback(
    (positionsTab: string, watchlistTab: string) => {
      if (!configRef.current) return;
      persistConfig({
        ...configRef.current,
        positionsTab,
        watchlistTab,
      });
    },
    [persistConfig]
  );

  const setAutoPullEnabled = useCallback(
    (enabled: boolean) => {
      if (!configRef.current) return;
      persistConfig({
        ...configRef.current,
        autoPullEnabled: enabled,
      });
    },
    [persistConfig]
  );

  const disconnectSpreadsheet = useCallback(() => {
    persistConfig(null);
    persistBaseline(null);
    setTabs([]);
    setAutoSyncConfirmedInSession(false);
    setSheetStatus('unlinked');
    setLastNotice('Disconnected linked Google Sheet (local web app data preserved).');
  }, [persistConfig, persistBaseline]);

  // Registry holding ONLY active-page published tables (inactive pages are ignored during save/sync)
  const activePageRef = useRef<ViewId>(activePage);
  activePageRef.current = activePage;
  const pageTablesRef = useRef<Partial<Record<ViewId, PageSheetTable[]>>>({});
  const lastSavedTabHashesRef = useRef<Record<string, string>>({});
  const isPageSavingRef = useRef(false);

  const updateSummaryForPage = useCallback((targetPage: ViewId) => {
    const tables = pageTablesRef.current[targetPage] || [];
    const valid = tables.filter((t) => t.tabName.trim() && t.rows.length > 0);
    const nextTabNames = valid.map((t) => t.tabName);
    const nextTotalRows = valid.reduce((sum, t) => sum + t.rows.length, 0);
    setActivePageSummary((prev) => {
      if (
        prev.totalRows === nextTotalRows &&
        prev.tabNames.length === nextTabNames.length &&
        prev.tabNames.every((n, i) => n === nextTabNames[i])
      ) {
        return prev;
      }
      return { tabNames: nextTabNames, totalRows: nextTotalRows };
    });
  }, []);

  const setActivePage = useCallback(
    (nextPage: ViewId) => {
      if (activePageRef.current === nextPage) return;
      activePageRef.current = nextPage;
      setActivePageState(nextPage);
      updateSummaryForPage(nextPage);
    },
    [updateSummaryForPage]
  );

  // Only accept data published by the currently active tab; ignore inactive tabs completely
  const publishPageTables = useCallback(
    (pageId: ViewId, tables: PageSheetTable[]) => {
      if (pageId !== activePageRef.current) return;
      pageTablesRef.current[pageId] = tables;
      updateSummaryForPage(pageId);
    },
    [updateSummaryForPage]
  );

  const checkSheetStatus = useCallback(async (): Promise<boolean> => {
    const activeCfg = configRef.current;
    if (!activeCfg?.spreadsheetId) {
      setSheetStatus('unlinked');
      return false;
    }
    const token = getGoogleAccessToken();
    if (!token) {
      setSheetStatus('expired');
      return false;
    }
    setSheetStatus('checking');
    const check = await verifySheetConnected(token, activeCfg.spreadsheetId);
    if (check.connected) {
      setTabs(check.info.tabs);
      setSheetStatus('connected');
      return true;
    }
    if (check.expired) {
      clearGoogleAccessToken();
      setNeedsAuth(true);
      setSheetStatus('expired');
    } else {
      setSheetStatus('disconnected');
    }
    return false;
  }, []);

  /**
   * Executes active-page-only save after reading live Google Sheet connection status first.
   * All inactive pages are ignored.
   */
  const executeActivePageSave = useCallback(
    async (opts?: { force?: boolean; silent?: boolean; explicitToken?: string }): Promise<boolean> => {
      if (isPageSavingRef.current) return false;
      const activeCfg = configRef.current;
      if (!activeCfg?.spreadsheetId) {
        setSheetStatus('unlinked');
        return false;
      }
      const token = opts?.explicitToken || getGoogleAccessToken();
      if (!token) {
        setSheetStatus('expired');
        if (!opts?.silent) setNeedsAuth(true);
        return false;
      }

      const currentView = activePageRef.current;
      const tables = (pageTablesRef.current[currentView] || []).filter(
        (t) => t.tabName.trim() && t.headers.length > 0 && t.rows.length > 0
      );
      if (!tables.length) {
        return false;
      }

      // Filter to changed tabs unless force=true (saves quota on unchanged static pages)
      const tablesToWrite = opts?.force
        ? tables
        : tables.filter((t) => lastSavedTabHashesRef.current[t.tabName] !== computePageTableHash(t));

      // Even if hashes match, verify sheet status periodically or skip redundant write
      if (!tablesToWrite.length) {
        return false;
      }

      isPageSavingRef.current = true;
      try {
        // pushActivePageTables calls verifySheetConnected FIRST before touching the spreadsheet
        const res = await pushActivePageTables({
          accessToken: token,
          spreadsheetId: activeCfg.spreadsheetId,
          tables: tablesToWrite,
        });

        if (res.status === 'disconnected') {
          if (res.expired) {
            clearGoogleAccessToken();
            setNeedsAuth(true);
            setSheetStatus('expired');
          } else {
            setSheetStatus('disconnected');
          }
          if (!opts?.silent && res.reason) {
            setLastError(res.reason);
          }
          return false;
        }

        if (res.status === 'saved') {
          setSheetStatus('connected');
          if (res.tabs) setTabs(res.tabs);
          for (const t of tablesToWrite) {
            lastSavedTabHashesRef.current[t.tabName] = computePageTableHash(t);
          }
          const now = Date.now();
          setLastPageSyncAtMs(now);
          const summary = `Saved ${res.savedTabNames.join(', ')} (${res.totalRows} rows)`;
          setLastPageSyncInfo(summary);
          persistConfig({
            ...activeCfg,
            lastPageSyncedAtMs: now,
            lastPageSyncedTab: res.savedTabNames.join(', '),
            lastSyncDirection: opts?.force ? 'push' : 'auto',
          });
          if (!opts?.silent) {
            setLastNotice(`${summary} to "${activeCfg.spreadsheetTitle}".`);
          }
          setLastError(null);
          return true;
        }
        return false;
      } catch (err) {
        const msg = handleAuthError(err);
        if (err instanceof GoogleAuthExpiredError) {
          setSheetStatus('expired');
        }
        if (!opts?.silent || err instanceof GoogleAuthExpiredError) {
          setLastError(msg);
        }
        return false;
      } finally {
        isPageSavingRef.current = false;
      }
    },
    [handleAuthError, persistConfig]
  );

  const requestSaveActivePageNow = useCallback(async () => {
    const activeCfg = configRef.current;
    if (!activeCfg) {
      setLastError('Connect or create a Google Sheet first.');
      return;
    }
    const token = await ensureToken();
    if (!token) return;

    const currentView = activePageRef.current;
    const tables = (pageTablesRef.current[currentView] || []).filter(
      (t) => t.tabName.trim() && t.headers.length > 0 && t.rows.length > 0
    );
    if (!tables.length) {
      setLastNotice(`No fetched rows currently on "${VIEW_LABELS[currentView]}" to save.`);
      return;
    }

    const totalRows = tables.reduce((s, t) => s + t.rows.length, 0);
    const targetTabs = tables.map((t) => t.tabName);

    setPendingConfirm({
      payload: {
        kind: 'push_page',
        title: `Save "${VIEW_LABELS[currentView]}" to Google Sheet?`,
        description:
          'Before writing, the app verifies that your Google Sheet is connected. Only this active tab\'s data will be saved to its dedicated sheet tab(s); all inactive tabs are ignored.',
        spreadsheetTitle: activeCfg.spreadsheetTitle,
        targetTabs,
        pageLabel: VIEW_LABELS[currentView],
        totalRows,
        confirmLabel: 'Confirm & Save Active Tab',
      },
      execute: async (freshToken) => {
        await executeActivePageSave({ force: true, silent: false, explicitToken: freshToken });
      },
    });
  }, [ensureToken, executeActivePageSave]);

  const requestEnableAutoPageSync = useCallback(async () => {
    const activeCfg = configRef.current;
    if (!activeCfg) {
      setLastError('Connect or create a Google Sheet first.');
      return;
    }
    const token = await ensureToken();
    if (!token) return;

    const currentView = activePageRef.current;
    const tables = (pageTablesRef.current[currentView] || []).filter(
      (t) => t.tabName.trim() && t.headers.length > 0 && t.rows.length > 0
    );
    const totalRows = tables.reduce((s, t) => s + t.rows.length, 0);
    const targetTabs = tables.map((t) => t.tabName);

    setPendingConfirm({
      payload: {
        kind: 'auto_sync',
        title: 'Enable 1-Minute Active Tab Auto-Sync?',
        description:
          'Every 1 minute, the app will first check your Google Sheet connection status, then save ONLY the currently active page\'s data into its dedicated Google Sheet tab(s).',
        spreadsheetTitle: activeCfg.spreadsheetTitle,
        targetTabs: targetTabs.length ? targetTabs : [`Active Tab (${VIEW_LABELS[currentView]})`],
        pageLabel: VIEW_LABELS[currentView],
        totalRows,
        confirmLabel: 'Enable 1-Min Auto-Sync',
      },
      execute: async (freshToken) => {
        setAutoSyncConfirmedInSession(true);
        persistConfig({
          ...activeCfg,
          autoPageSyncEnabled: true,
        });
        await executeActivePageSave({ force: true, silent: false, explicitToken: freshToken });
      },
    });
  }, [ensureToken, executeActivePageSave, persistConfig]);

  const disableAutoPageSync = useCallback(() => {
    setAutoSyncConfirmedInSession(false);
    if (configRef.current) {
      persistConfig({
        ...configRef.current,
        autoPageSyncEnabled: false,
      });
    }
    setLastNotice('Paused 1-minute active-tab Google Sheets auto-sync.');
  }, [persistConfig]);

  const autoPageSyncActive = Boolean(
    autoSyncConfirmedInSession &&
      config?.autoPageSyncEnabled &&
      config?.spreadsheetId &&
      !needsAuth
  );

  // 30 seconds on active page before initial auto-save, then 1-minute recurring sync for active tab only
  useEffect(() => {
    if (!autoPageSyncActive) return;
    let initialTimer: number | null = null;
    let intervalTimer: number | null = null;

    initialTimer = window.setTimeout(() => {
      if (document.visibilityState === 'visible') {
        void executeActivePageSave({ force: false, silent: true });
      }
      intervalTimer = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
          void executeActivePageSave({ force: false, silent: true });
        }
      }, AUTO_PAGE_SYNC_INTERVAL_MS);
    }, 30_000);

    return () => {
      if (initialTimer) clearTimeout(initialTimer);
      if (intervalTimer) clearInterval(intervalTimer);
    };
  }, [autoPageSyncActive, activePage, executeActivePageSave]);

  const pushMarketLogsNow = useCallback(
    async (rows: FastInfoRow[]) => {
      const activeCfg = configRef.current;
      if (!activeCfg || !rows.length) return;
      const token = getGoogleAccessToken();
      if (!token) return;
      const check = await verifySheetConnected(token, activeCfg.spreadsheetId);
      if (!check.connected) return;
      try {
        await pushBackgroundMarketLogs(token, activeCfg.spreadsheetId, rows, simTrades);
      } catch {
        // non-fatal explicit log
      }
    },
    [simTrades]
  );

  const clearNotice = useCallback(() => {
    setLastNotice(null);
    setLastError(null);
  }, []);

  const value = useMemo<GoogleSheetsContextValue>(
    () => ({
      user,
      needsAuth,
      isSigningIn,
      isSyncing,
      config,
      tabs,
      lastError,
      lastNotice,
      diffSummary,
      hasPendingPush,
      activePage,
      setActivePage,
      publishPageTables,
      activePageSummary,
      sheetStatus,
      autoPageSyncActive,
      lastPageSyncAtMs,
      lastPageSyncInfo,
      checkSheetStatus,
      requestSaveActivePageNow,
      requestEnableAutoPageSync,
      disableAutoPageSync,
      signIn,
      signOut,
      requestCreateSpreadsheet,
      connectExistingSpreadsheet,
      requestAddStandardTabs,
      updateTabMapping,
      setAutoPullEnabled,
      pullNow,
      pushMarketLogsNow,
      requestPushNow,
      disconnectSpreadsheet,
      clearNotice,
    }),
    [
      user,
      needsAuth,
      isSigningIn,
      isSyncing,
      config,
      tabs,
      lastError,
      lastNotice,
      diffSummary,
      hasPendingPush,
      activePage,
      setActivePage,
      publishPageTables,
      activePageSummary,
      sheetStatus,
      autoPageSyncActive,
      lastPageSyncAtMs,
      lastPageSyncInfo,
      checkSheetStatus,
      requestSaveActivePageNow,
      requestEnableAutoPageSync,
      disableAutoPageSync,
      signIn,
      signOut,
      requestCreateSpreadsheet,
      connectExistingSpreadsheet,
      requestAddStandardTabs,
      updateTabMapping,
      setAutoPullEnabled,
      pullNow,
      pushMarketLogsNow,
      requestPushNow,
      disconnectSpreadsheet,
      clearNotice,
    ]
  );

  return (
    <GoogleSheetsContext.Provider value={value}>
      {children}
      <GoogleSheetConfirmModal
        open={Boolean(pendingConfirm)}
        payload={pendingConfirm?.payload || null}
        busy={isSyncing}
        onConfirm={() => void handleConfirmExecute()}
        onCancel={() => {
          if (!isSyncing) setPendingConfirm(null);
        }}
      />
    </GoogleSheetsContext.Provider>
  );
};

export function useGoogleSheets(): GoogleSheetsContextValue {
  const ctx = useContext(GoogleSheetsContext);
  if (!ctx) throw new Error('useGoogleSheets must be used inside GoogleSheetsProvider');
  return ctx;
}
