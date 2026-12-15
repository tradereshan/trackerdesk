import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MacroSignal, SymbolSource, UnifiedNotification } from '../types';
import {
  dedupeNotifications,
  extractMacroSignalSymbol,
  extractSymbolFromAlertMessage,
  filterRecentNotifications,
  getMacroSignalAlarmKey,
  getNotificationAlarmKey,
  inferSymbolSource,
  isPreferredAlertSymbol,
} from '../utils/alertDedupe';
import { readStorageJson, writeStorageJson } from '../utils/format';
import {
  isGlobalSoundMuted,
  playAlertBeep,
  setGlobalSoundMuted,
} from '../utils/sound';

const NOTIFICATIONS_KEY = 'trackerdesk-notifications-v1';

export interface ToastItem {
  id: number;
  msg: string;
  dedupeKey?: string;
}

export interface PushToastMeta {
  symbol?: string;
  source?: SymbolSource;
  isUpdate?: boolean;
}

export interface UseNotificationCenterOptions {
  macroSignals: MacroSignal[];
  initialAlertSound?: boolean;
}

export function useNotificationCenter({
  macroSignals,
  initialAlertSound = true,
}: UseNotificationCenterOptions) {
  const [soundMuted, setSoundMuted] = useState<boolean>(() => isGlobalSoundMuted());
  const [alertSound, setAlertSound] = useState<boolean>(() =>
    isGlobalSoundMuted() ? false : initialAlertSound
  );
  const alertSoundRef = useRef(alertSound);
  alertSoundRef.current = alertSound;

  const [notifications, setNotifications] = useState<UnifiedNotification[]>(() => {
    const saved = readStorageJson<unknown>(NOTIFICATIONS_KEY, []);
    return Array.isArray(saved) ? dedupeNotifications(saved as UnifiedNotification[]) : [];
  });

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(0);
  const toastTimersRef = useRef<Map<number, number>>(new Map());
  const lastMacroSigRef = useRef<Map<string, string>>(new Map());

  // Automatically expire alerts older than 2 days on focus / periodic check
  useEffect(() => {
    const pruneExpired = () => {
      setNotifications((prev) => {
        const next = filterRecentNotifications(prev);
        return next.length === prev.length ? prev : next;
      });
    };
    const timer = window.setInterval(pruneExpired, 15 * 60 * 1000);
    const onVis = () => {
      if (!document.hidden) pruneExpired();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  useEffect(() => {
    writeStorageJson(NOTIFICATIONS_KEY, filterRecentNotifications(notifications).slice(0, 60));
  }, [notifications]);

  // Clear pending toast dismiss timers on unmount
  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const toggleGlobalMute = useCallback(() => {
    setSoundMuted((prev) => {
      const next = !prev;
      setGlobalSoundMuted(next);
      setAlertSound(!next);
      return next;
    });
  }, []);

  const appendNotification = useCallback(
    (
      category: UnifiedNotification['category'],
      message: string,
      symbol?: string,
      source?: SymbolSource
    ) => {
      const resolvedSymbol = symbol || extractSymbolFromAlertMessage(message);
      if (
        (category === 'breakout' || category === 'macro') &&
        resolvedSymbol &&
        !isPreferredAlertSymbol(resolvedSymbol)
      ) {
        return;
      }
      const resolvedSource = source || inferSymbolSource(resolvedSymbol);
      const now = Date.now();
      const isUpdatableAlarm =
        category === 'price' || category === 'breakout' || category === 'macro';
      const targetKey = getNotificationAlarmKey({
        id: 'tmp',
        category,
        message,
        symbol: resolvedSymbol,
      });

      setNotifications((prev) => {
        const activePrev = filterRecentNotifications(prev, now);
        if (isUpdatableAlarm) {
          const existingIdx = activePrev.findIndex(
            (item) => getNotificationAlarmKey(item) === targetKey
          );
          if (existingIdx !== -1) {
            const existing = activePrev[existingIdx];
            const messageChanged = existing.message !== message;
            const updated: UnifiedNotification = {
              ...existing,
              category,
              message,
              symbol: resolvedSymbol || existing.symbol,
              source: resolvedSource || existing.source,
              atMs: now,
              read: messageChanged ? false : existing.read,
            };
            const rest = activePrev.filter((_, idx) => idx !== existingIdx);
            return [updated, ...rest].slice(0, 60);
          }
        }

        return [
          {
            id: `n-${now}-${Math.random().toString(36).slice(2, 6)}`,
            category,
            message,
            symbol: resolvedSymbol,
            source: resolvedSource,
            atMs: now,
            read: false,
          },
          ...activePrev.slice(0, 59),
        ];
      });
    },
    []
  );

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (msg: string, meta?: PushToastMeta) => {
      const extractedSym = meta?.symbol || extractSymbolFromAlertMessage(msg);
      const dedupeKey = extractedSym
        ? `toast:${getNotificationAlarmKey({
            id: 't',
            category: 'breakout',
            message: msg,
            symbol: extractedSym,
          })}`
        : undefined;
      const id = ++toastIdRef.current;

      setToasts((prev) => {
        if (dedupeKey) {
          const filtered = prev.filter((t) => t.dedupeKey !== dedupeKey);
          return [...filtered.slice(-3), { id, msg, dedupeKey }];
        }
        return [...prev.slice(-3), { id, msg }];
      });

      const timerId = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3800);
      toastTimersRef.current.set(id, timerId);

      const low = msg.toLowerCase();
      if (low.startsWith('price alert:') || low.startsWith('indicator alert:')) {
        appendNotification('price', msg, extractedSym, meta?.source);
      } else if (
        low.includes('breakout') ||
        low.includes('breakdown') ||
        low.includes('crossed') ||
        low.includes('dollar fall') ||
        low.includes('dollar up') ||
        low.includes('inr ▲') ||
        low.includes('inr ▼') ||
        low.includes('tailwind') ||
        low.includes('headwind')
      ) {
        appendNotification('breakout', msg, extractedSym, meta?.source);
        if (!meta?.isUpdate && alertSoundRef.current && !isGlobalSoundMuted()) {
          playAlertBeep();
        }
      } else if (
        low.startsWith('auto-closed') ||
        low.startsWith('filled ') ||
        low.startsWith('tp1 ') ||
        low.startsWith('scaled out') ||
        low.startsWith('placed ') ||
        low.startsWith('executed ')
      ) {
        appendNotification('simulator', msg, extractedSym, meta?.source);
      }
    },
    [appendNotification]
  );

  // Beep on new macro alert & upsert single row per symbol when details/percentages update
  useEffect(() => {
    const nextMap = new Map<string, string>();
    const wasEmpty = lastMacroSigRef.current.size === 0;
    let hasNewSignal = false;

    for (const s of macroSignals) {
      const alarmKey = getMacroSignalAlarmKey(s);
      const fullMsg = `${s.title} — ${s.detail}`;
      nextMap.set(alarmKey, fullMsg);

      const symToken = extractMacroSignalSymbol(s);
      const symSrc = inferSymbolSource(symToken);
      const prevMsg = lastMacroSigRef.current.get(alarmKey);

      if (wasEmpty) {
        setNotifications((prev) => {
          let dirty = false;
          const next = prev.map((item) => {
            if (
              (item.category === 'macro' ||
                item.category === 'breakout' ||
                item.category === 'price') &&
              getNotificationAlarmKey(item) === alarmKey &&
              item.message !== fullMsg
            ) {
              dirty = true;
              return {
                ...item,
                category: 'macro' as const,
                message: fullMsg,
                symbol: symToken || item.symbol,
                source: symSrc || item.source,
                atMs: Date.now(),
              };
            }
            return item;
          });
          return dirty ? next : prev;
        });
      } else {
        if (!prevMsg) {
          hasNewSignal = true;
          appendNotification('macro', fullMsg, symToken, symSrc);
        } else if (prevMsg !== fullMsg) {
          appendNotification('macro', fullMsg, symToken, symSrc);
        }
      }
    }

    lastMacroSigRef.current = nextMap;
    if (hasNewSignal && alertSound && !soundMuted) {
      playAlertBeep();
    }
  }, [macroSignals, alertSound, soundMuted, appendNotification]);

  const markAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const clearNotifications = useCallback(() => {
    setNotifications([]);
  }, []);

  const recentNotifications = useMemo(
    () => filterRecentNotifications(notifications),
    [notifications]
  );

  const { unreadNotificationCount, macroOnlyAlertCount } = useMemo(() => {
    const unread = recentNotifications.filter((n) => !n.read);
    const unreadKeys = new Set(unread.map((n) => getNotificationAlarmKey(n)));
    const macroOnly = macroSignals.filter(
      (s) => !unreadKeys.has(getMacroSignalAlarmKey(s))
    ).length;
    return {
      unreadNotificationCount: unread.length,
      macroOnlyAlertCount: macroOnly,
    };
  }, [recentNotifications, macroSignals]);

  return {
    notifications,
    recentNotifications,
    unreadNotificationCount,
    macroOnlyAlertCount,
    toasts,
    pushToast,
    dismissToast,
    appendNotification,
    markAllRead,
    clearNotifications,
    soundMuted,
    alertSound,
    setAlertSound,
    toggleGlobalMute,
  };
}
