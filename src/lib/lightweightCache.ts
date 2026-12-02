import type { FactoryConnection, MixedOrder, Product } from '../types/zapei';
import type { PublicDirectoryUser } from './firebase';

const DB_NAME = 'chatfi_lightweight_cache_v1';
const DB_VERSION = 1;
const STORE_DIRECTORY = 'directory_peers';
const STORE_ORDERS = 'orders_snapshots';

const DIRECTORY_MEMORY_TTL_MS = 10 * 60 * 1000;
const DIRECTORY_DISK_TTL_MS = 24 * 60 * 60 * 1000;
const STOREFRONT_BUNDLE_TTL_MS = 2 * 60 * 1000;
const SEARCH_CACHE_TTL_MS = 60 * 1000;

interface CachedDirectoryEntry {
  uid: string;
  user: PublicDirectoryUser;
  fetchedAtMs: number;
}

interface CachedOrdersBucket {
  uid: string;
  orders: MixedOrder[];
  updatedAtMs: number;
}

export interface StorefrontCatalogBundle {
  ownerUid: string;
  products: Product[];
  connections: FactoryConnection[];
  fetchedAtMs: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_DIRECTORY)) {
          db.createObjectStore(STORE_DIRECTORY, { keyPath: 'uid' });
        }
        if (!db.objectStoreNames.contains(STORE_ORDERS)) {
          db.createObjectStore(STORE_ORDERS, { keyPath: 'uid' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function compactDirectoryUserForCache(user: PublicDirectoryUser): PublicDirectoryUser {
  return {
    ...user,
    avatarUrl:
      user.avatarUrl && user.avatarUrl.length <= 65000 ? user.avatarUrl : undefined,
  };
}

// In-memory hot caches (instant, zero serialization overhead)
const dirMemCache = new Map<string, CachedDirectoryEntry>();
const storefrontBundleCache = new Map<string, StorefrontCatalogBundle>();
const directorySearchCache = new Map<
  string,
  { users: PublicDirectoryUser[]; fetchedAtMs: number }
>();

export function getFreshMemoryDirectoryUser(
  uid: string,
  maxAgeMs = DIRECTORY_MEMORY_TTL_MS
): PublicDirectoryUser | null {
  const entry = dirMemCache.get(uid);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAtMs > maxAgeMs) return null;
  return entry.user;
}

export function rememberDirectoryUsersInMemory(
  users: PublicDirectoryUser[],
  fetchedAtMs = Date.now()
): void {
  for (const user of users) {
    if (!user?.uid) continue;
    dirMemCache.set(user.uid, {
      uid: user.uid,
      user,
      fetchedAtMs,
    });
  }
}

export async function readCachedDirectoryPeers(
  maxAgeMs = DIRECTORY_DISK_TTL_MS
): Promise<PublicDirectoryUser[]> {
  const db = await openCacheDb();
  if (!db) return [];
  const cutoff = Date.now() - maxAgeMs;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_DIRECTORY, 'readonly');
      const store = tx.objectStore(STORE_DIRECTORY);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result)
          ? (req.result as CachedDirectoryEntry[])
          : [];
        const valid: PublicDirectoryUser[] = [];
        for (const row of rows) {
          if (row?.user?.uid && row.fetchedAtMs >= cutoff) {
            valid.push(row.user);
            if (!dirMemCache.has(row.uid)) {
              dirMemCache.set(row.uid, row);
            }
          }
        }
        resolve(valid);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function writeCachedDirectoryPeers(
  users: PublicDirectoryUser[]
): Promise<void> {
  if (users.length === 0) return;
  const now = Date.now();
  rememberDirectoryUsersInMemory(users, now);
  const db = await openCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_DIRECTORY, 'readwrite');
      const store = tx.objectStore(STORE_DIRECTORY);
      for (const user of users.slice(0, 200)) {
        if (!user?.uid) continue;
        const entry: CachedDirectoryEntry = {
          uid: user.uid,
          user: compactDirectoryUserForCache(user),
          fetchedAtMs: now,
        };
        store.put(entry);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function readCachedOrdersSnapshot(uid: string): Promise<MixedOrder[]> {
  if (!uid) return [];
  const db = await openCacheDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_ORDERS, 'readonly');
      const req = tx.objectStore(STORE_ORDERS).get(uid);
      req.onsuccess = () => {
        const res = req.result as CachedOrdersBucket | undefined;
        resolve(Array.isArray(res?.orders) ? res.orders : []);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function clearCachedOrdersSnapshot(uid: string): Promise<void> {
  if (!uid) return;
  const db = await openCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_ORDERS, 'readwrite');
      tx.objectStore(STORE_ORDERS).delete(uid);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function writeCachedOrdersSnapshot(
  uid: string,
  orders: MixedOrder[]
): Promise<void> {
  if (!uid) return;
  if (orders.length === 0) {
    await clearCachedOrdersSnapshot(uid);
    return;
  }
  const db = await openCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      // Store up to the 50 most recent orders with bulky inline receipt images trimmed
      // only if excessively huge, keeping instant offline/cold-start UX fast.
      const compactOrders = orders.slice(0, 50).map((o) => ({
        ...o,
        shippingReceiptUrl:
          o.shippingReceiptUrl && o.shippingReceiptUrl.length > 350000
            ? undefined
            : o.shippingReceiptUrl,
        factoryShippingReceiptUrl:
          o.factoryShippingReceiptUrl && o.factoryShippingReceiptUrl.length > 350000
            ? undefined
            : o.factoryShippingReceiptUrl,
        subOrders: o.subOrders.map((s) => ({
          ...s,
          receiptUrl:
            s.receiptUrl && s.receiptUrl.length > 350000 ? undefined : s.receiptUrl,
        })),
      }));
      const tx = db.transaction(STORE_ORDERS, 'readwrite');
      tx.objectStore(STORE_ORDERS).put({
        uid,
        orders: compactOrders,
        updatedAtMs: Date.now(),
      } satisfies CachedOrdersBucket);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function getCachedStorefrontBundle(
  ownerUid: string,
  maxAgeMs = STOREFRONT_BUNDLE_TTL_MS
): StorefrontCatalogBundle | null {
  const entry = storefrontBundleCache.get(ownerUid);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAtMs > maxAgeMs) return null;
  return entry;
}

export function setCachedStorefrontBundle(bundle: StorefrontCatalogBundle): void {
  storefrontBundleCache.set(bundle.ownerUid, bundle);
}

export function invalidateStorefrontBundleCache(ownerUid?: string): void {
  if (ownerUid) {
    storefrontBundleCache.delete(ownerUid);
  } else {
    storefrontBundleCache.clear();
  }
}

export function getCachedDirectorySearch(
  cacheKey: string,
  maxAgeMs = SEARCH_CACHE_TTL_MS
): PublicDirectoryUser[] | null {
  const entry = directorySearchCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAtMs > maxAgeMs) return null;
  return entry.users;
}

export function setCachedDirectorySearch(
  cacheKey: string,
  users: PublicDirectoryUser[]
): void {
  if (directorySearchCache.size > 60) {
    const firstKey = directorySearchCache.keys().next().value;
    if (firstKey) directorySearchCache.delete(firstKey);
  }
  directorySearchCache.set(cacheKey, {
    users,
    fetchedAtMs: Date.now(),
  });
}

const CALLS_CACHE_PREFIX = 'chatfi_calls_cache_v1_';

export function readCachedCallsSnapshot<T>(uid: string): T[] {
  if (!uid || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${CALLS_CACHE_PREFIX}${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedCallsSnapshot<T>(uid: string, calls: T[]): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${CALLS_CACHE_PREFIX}${uid}`,
      JSON.stringify(calls.slice(0, 30))
    );
  } catch {
    // ignore storage quota
  }
}

const USER_STOREFRONT_TTL_MS = 60 * 1000;
const userStorefrontMemCache = new Map<
  string,
  { value: unknown; fetchedAtMs: number }
>();

export function getCachedUserStorefront<T>(
  uid: string,
  maxAgeMs = USER_STOREFRONT_TTL_MS
): T | null {
  const entry = userStorefrontMemCache.get(uid);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAtMs > maxAgeMs) return null;
  return entry.value as T;
}

export function setCachedUserStorefront<T>(uid: string, value: T): void {
  if (!uid) return;
  if (userStorefrontMemCache.size > 150) {
    const firstKey = userStorefrontMemCache.keys().next().value;
    if (firstKey) userStorefrontMemCache.delete(firstKey);
  }
  userStorefrontMemCache.set(uid, { value, fetchedAtMs: Date.now() });
}

