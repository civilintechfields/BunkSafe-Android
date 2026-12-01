/**
 * offlineStore.ts
 * Small IndexedDB key-value store holding, per user, (1) the last snapshot of their data and
 * (2) the queue of changes made while offline that still have to be sent to Supabase.
 * If IndexedDB is unavailable (some private modes) it falls back to memory: the app still
 * works online, it just cannot survive a restart while offline.
 */

const DB = 'bunksafe-offline';
const STORE = 'kv';

const memory = new Map<string, unknown>();
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

export async function kvGetMany(keys: string[]): Promise<unknown[]> {
  try {
    const db = await open();
    return await new Promise<unknown[]>((resolve, reject) => {
      const store = db.transaction(STORE).objectStore(STORE);
      const out: unknown[] = new Array(keys.length);
      let left = keys.length;
      if (!left) { resolve(out); return; }
      keys.forEach((k, i) => {
        const r = store.get(k);
        r.onsuccess = () => { out[i] = r.result; if (--left === 0) resolve(out); };
        r.onerror = () => reject(r.error);
      });
    });
  } catch {
    return keys.map((k) => memory.get(k));
  }
}

/** Writes all entries in ONE transaction, so the snapshot and the queue never disagree after a crash. */
export async function kvSetMany(entries: [string, unknown][]): Promise<void> {
  entries.forEach(([k, v]) => memory.set(k, v));
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      entries.forEach(([k, v]) => store.put(v, k));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch { /* memory copy above keeps the session working */ }
}

export async function kvDeleteMany(keys: string[]): Promise<void> {
  keys.forEach((k) => memory.delete(k));
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      keys.forEach((k) => store.delete(k));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* nothing else to do */ }
}

export const cacheKey = (userId: string) => `cache:${userId}`;
export const outboxKey = (userId: string) => `outbox:${userId}`;
