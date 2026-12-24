type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

const globalForCache = globalThis as unknown as {
  lfServerCache: Map<string, CacheEntry<unknown>> | undefined;
  lfInFlight: Map<string, Promise<unknown>> | undefined;
};

function getCacheStore(): Map<string, CacheEntry<unknown>> {
  if (!globalForCache.lfServerCache) {
    globalForCache.lfServerCache = new Map();
  }
  return globalForCache.lfServerCache;
}

function getInFlightStore(): Map<string, Promise<unknown>> {
  if (!globalForCache.lfInFlight) {
    globalForCache.lfInFlight = new Map();
  }
  return globalForCache.lfInFlight;
}

/**
 * In-memory TTL + in-flight deduplication cache for expensive Meta Graph,
 * Hostinger MySQL, and aggregated report queries.
 */
export async function getOrSetCache<T>(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  options?: { force?: boolean }
): Promise<{ data: T; cached: boolean }> {
  const store = getCacheStore();
  const now = Date.now();

  if (!options?.force) {
    const hit = store.get(key) as CacheEntry<T> | undefined;
    if (hit && hit.expiresAt > now) {
      return { data: hit.value, cached: true };
    }
  }

  const inFlight = getInFlightStore();
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing && !options?.force) {
    const data = await existing;
    return { data, cached: false };
  }

  const promise = fetcher()
    .then((result) => {
      store.set(key, { value: result, expiresAt: Date.now() + ttlMs });
      if (store.size > 200) {
        for (const [k, entry] of store.entries()) {
          if (entry.expiresAt <= Date.now()) store.delete(k);
        }
      }
      return result;
    })
    .finally(() => {
      inFlight.delete(key);
    });

  inFlight.set(key, promise);
  const data = await promise;
  return { data, cached: false };
}

export function invalidateCacheByPrefix(prefix: string): void {
  const store = getCacheStore();
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
}

export function invalidateAllDashboardCaches(): void {
  invalidateCacheByPrefix("leads:");
  invalidateCacheByPrefix("reports:");
  invalidateCacheByPrefix("meta-audit:");
  invalidateCacheByPrefix("website-mysql:");
}
