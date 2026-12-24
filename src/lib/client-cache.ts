const memCache = new Map<string, { value: unknown; savedAt: number }>();

const DEFAULT_MAX_AGE_MS = 5 * 60 * 1000;

export function readClientCache<T>(key: string, maxAgeMs = DEFAULT_MAX_AGE_MS): T | null {
  const mem = memCache.get(key);
  if (mem && Date.now() - mem.savedAt <= maxAgeMs) {
    return mem.value as T;
  }

  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`lf_swr:${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { value: T; savedAt: number };
    if (Date.now() - parsed.savedAt > maxAgeMs) {
      window.sessionStorage.removeItem(`lf_swr:${key}`);
      return null;
    }
    memCache.set(key, parsed);
    return parsed.value;
  } catch {
    return null;
  }
}

export function writeClientCache<T>(key: string, value: T): void {
  const entry = { value, savedAt: Date.now() };
  memCache.set(key, entry);

  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(`lf_swr:${key}`, JSON.stringify(entry));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function clearClientCache(prefix?: string): void {
  if (!prefix) {
    memCache.clear();
  } else {
    for (const k of memCache.keys()) {
      if (k.startsWith(prefix)) memCache.delete(k);
    }
  }

  if (typeof window === "undefined") return;
  try {
    const targetPrefix = prefix ? `lf_swr:${prefix}` : "lf_swr:";
    for (let i = window.sessionStorage.length - 1; i >= 0; i -= 1) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(targetPrefix)) {
        window.sessionStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore storage errors
  }
}
