// Shared client-side request coalescing, bounded memory TTL cache, and optional localStorage persistence.
// Prevents duplicate parallel fetches across components, StrictMode double-mounts, and quick tab switching.

interface MemoryEntry<T> {
  at: number;
  val: T;
}

interface StoredEntry<T> {
  at: number;
  v: T;
}

const MEM_CACHE = new Map<string, MemoryEntry<unknown>>();
const IN_FLIGHT = new Map<string, Promise<unknown>>();
const MAX_MEM_ENTRIES = 160;
const LS_PREFIX = 'td-netcache-v1:';
const MAX_LS_ENTRIES = 36;

function setMemCache<T>(key: string, val: T) {
  if (MEM_CACHE.has(key)) MEM_CACHE.delete(key);
  MEM_CACHE.set(key, { at: Date.now(), val });
  while (MEM_CACHE.size > MAX_MEM_ENTRIES) {
    const oldest = MEM_CACHE.keys().next().value;
    if (oldest === undefined) break;
    MEM_CACHE.delete(oldest);
  }
}

function readStored<T>(storageKey: string, ttlMs: number): { at: number; val: T } | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${LS_PREFIX}${storageKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredEntry<T>;
    if (!parsed || typeof parsed.at !== 'number' || !('v' in parsed)) return null;
    if (Date.now() - parsed.at > ttlMs) {
      window.localStorage.removeItem(`${LS_PREFIX}${storageKey}`);
      return null;
    }
    return { at: parsed.at, val: parsed.v };
  } catch {
    return null;
  }
}

function pruneOldStoredEntries() {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const items: { k: string; at: number }[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(LS_PREFIX)) continue;
      let at = 0;
      try {
        const parsed = JSON.parse(window.localStorage.getItem(k) || '');
        if (typeof parsed?.at === 'number') at = parsed.at;
      } catch {
        // evict corrupt entry immediately
      }
      items.push({ k, at });
    }
    if (items.length <= MAX_LS_ENTRIES) return;
    items.sort((a, b) => a.at - b.at);
    const removeCount = items.length - MAX_LS_ENTRIES;
    for (let i = 0; i < removeCount; i++) {
      window.localStorage.removeItem(items[i].k);
    }
  } catch {
    // ignore storage errors
  }
}

function writeStored<T>(storageKey: string, val: T) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const fullKey = `${LS_PREFIX}${storageKey}`;
    const serialized = JSON.stringify({ at: Date.now(), v: val } satisfies StoredEntry<T>);
    // Avoid bloating localStorage with oversized payloads (> 250 KB)
    if (serialized.length > 250_000) return;
    window.localStorage.setItem(fullKey, serialized);
    pruneOldStoredEntries();
  } catch {
    // QuotaExceededError: clear all td-netcache entries and retry once
    try {
      const keysToDrop: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(LS_PREFIX)) keysToDrop.push(k);
      }
      keysToDrop.forEach((k) => window.localStorage.removeItem(k));
      const serialized = JSON.stringify({ at: Date.now(), v: val } satisfies StoredEntry<T>);
      if (serialized.length <= 250_000) {
        window.localStorage.setItem(`${LS_PREFIX}${storageKey}`, serialized);
      }
    } catch {
      // storage disabled/full
    }
  }
}

export interface CachedFetchOptions<T> {
  cacheKey?: string;
  ttlMs?: number;
  persistKey?: string;
  persistTtlMs?: number;
  force?: boolean;
  init?: RequestInit;
  validate?: (data: T) => boolean;
}

export function getCachedJsonSync<T>(
  cacheKey: string,
  ttlMs: number,
  persistKey?: string,
  persistTtlMs?: number
): T | null {
  const hit = MEM_CACHE.get(cacheKey);
  if (hit && Date.now() - hit.at <= ttlMs) {
    return hit.val as T;
  }
  if (persistKey) {
    const pTtl = persistTtlMs ?? ttlMs;
    const stored = readStored<T>(persistKey, pTtl);
    if (stored) {
      MEM_CACHE.set(cacheKey, { at: stored.at, val: stored.val });
      return stored.val;
    }
  }
  return null;
}

export async function cachedFetchJson<T>(
  url: string,
  options: CachedFetchOptions<T> = {}
): Promise<T> {
  const {
    cacheKey = url,
    ttlMs = 30_000,
    persistKey,
    persistTtlMs,
    force = false,
    init,
    validate,
  } = options;

  if (!force) {
    const memHit = MEM_CACHE.get(cacheKey);
    if (memHit && Date.now() - memHit.at <= ttlMs) {
      return memHit.val as T;
    }
    if (persistKey) {
      const stored = readStored<T>(persistKey, persistTtlMs ?? ttlMs);
      if (stored) {
        MEM_CACHE.set(cacheKey, { at: stored.at, val: stored.val });
        return stored.val;
      }
    }
  }

  const inflightKey = force ? `${cacheKey}::force` : cacheKey;
  const existing = IN_FLIGHT.get(inflightKey) as Promise<T> | undefined;
  if (existing) return existing;

  const task = (async (): Promise<T> => {
    const res = await fetch(url, init);
    const json = (await res.json()) as T;
    if (!res.ok) {
      const errMsg =
        (json as { error?: string } | null)?.error || `HTTP ${res.status}`;
      throw new Error(errMsg);
    }
    if (validate && !validate(json)) {
      const errMsg =
        (json as { error?: string } | null)?.error || 'Invalid server payload';
      throw new Error(errMsg);
    }
    setMemCache(cacheKey, json);
    if (persistKey) {
      writeStored(persistKey, json);
    }
    return json;
  })().finally(() => {
    if (IN_FLIGHT.get(inflightKey) === task) {
      IN_FLIGHT.delete(inflightKey);
    }
  });

  IN_FLIGHT.set(inflightKey, task);
  return task;
}

export function prefetchJson<T>(
  url: string,
  options: CachedFetchOptions<T> = {}
): void {
  if (typeof document !== 'undefined' && document.hidden) return;
  const cacheKey = options.cacheKey || url;
  const ttlMs = options.ttlMs ?? 30_000;
  if (getCachedJsonSync<T>(cacheKey, ttlMs, options.persistKey, options.persistTtlMs)) {
    return;
  }
  void cachedFetchJson<T>(url, options).catch(() => undefined);
}
