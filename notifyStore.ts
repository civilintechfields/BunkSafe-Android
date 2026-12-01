/** Tiny IndexedDB key-value store shared by the page and the service worker (localStorage is not available in a SW). */
import { DEFAULT_PREFS, type NotifyPrefs, type Snapshot } from './notifyRules';

const DB = 'bunksafe-notify';
const STORE = 'kv';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function get<T>(key: string): Promise<T | undefined> {
  try {
    const db = await open();
    return await new Promise<T | undefined>((resolve, reject) => {
      const r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => resolve(r.result as T | undefined);
      r.onerror = () => reject(r.error);
    });
  } catch { return undefined; }
}

async function set(key: string, value: unknown): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* private mode etc: notifications just degrade */ }
}

export const loadPrefs = async (): Promise<NotifyPrefs> => ({ ...DEFAULT_PREFS, ...(await get<NotifyPrefs>('prefs')) });
export const savePrefs = (p: NotifyPrefs) => set('prefs', p);
export const loadSnapshot = async (): Promise<Snapshot | null> => (await get<Snapshot>('snapshot')) ?? null;
export const saveSnapshot = (s: Snapshot | null) => set('snapshot', s);
export const loadSent = async (): Promise<Record<string, true>> => (await get<Record<string, true>>('sent')) ?? {};
export const saveSent = (s: Record<string, true>) => set('sent', s);
