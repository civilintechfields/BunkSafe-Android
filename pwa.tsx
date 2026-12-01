import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Browser } from '@capacitor/browser';
import { RefreshCw, X } from 'lucide-react';
import { isNative } from './notify';
import { CURRENT_BUILD, fetchLatestRelease, updatesConfigured, type LatestRelease } from './nativeUpdate';

const CHECK_EVERY_MS = 30 * 60 * 1000;

/** Delete runtime caches so no stale response survives. The versioned Workbox precache is kept:
 *  the new service worker has already filled it with the fresh build, and wiping it would break offline use. */
async function clearRuntimeCaches() {
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => !k.startsWith('workbox-precache')).map((k) => caches.delete(k)));
  } catch { /* Cache API unavailable */ }
}

/** Last resort if the waiting worker never takes over: drop everything and reload from the network. */
async function hardReset() {
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  } finally { window.location.reload(); }
}

function useWebUpdate() {
  const [checking, setChecking] = useState(false);
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      const poll = () => { if (navigator.onLine) void reg.update().catch(() => {}); };
      window.setInterval(poll, CHECK_EVERY_MS);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poll(); });
    },
  });

  const applyUpdate = async () => {
    await clearRuntimeCaches();
    // Tells the waiting worker to skipWaiting, then reloads once it controls the page.
    void updateServiceWorker(true);
    window.setTimeout(() => { void hardReset(); }, 4000); // safety net, never reached on the normal path
  };

  const checkNow = async (): Promise<'available' | 'latest' | 'unsupported'> => {
    if (!('serviceWorker' in navigator)) return 'unsupported';
    setChecking(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update();
      await new Promise((r) => setTimeout(r, 800)); // let `needRefresh` propagate
      return reg?.waiting ? 'available' : 'latest';
    } catch { return 'latest'; } finally { setChecking(false); }
  };

  return { needRefresh, dismiss: () => setNeedRefresh(false), applyUpdate, checkNow, checking };
}

/** Android app: no service worker. A newer GitHub Release means "download the new APK" (Android then installs it over this one). */
function useNativeUpdate() {
  const [latest, setLatest] = useState<LatestRelease | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [checking, setChecking] = useState(false);

  const run = async () => {
    const r = await fetchLatestRelease();
    if (r && r.build > CURRENT_BUILD) setLatest(r);
    return r;
  };
  useEffect(() => {
    if (!updatesConfigured()) return;
    void run();
    const onVis = () => { if (document.visibilityState === 'visible') void run(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  return {
    needRefresh: Boolean(latest) && !dismissed,
    dismiss: () => setDismissed(true),
    applyUpdate: async () => { if (latest) await Browser.open({ url: latest.url }); },
    checkNow: async (): Promise<'available' | 'latest' | 'unsupported'> => {
      if (!updatesConfigured()) return 'unsupported';
      setChecking(true);
      const r = await run();
      setChecking(false);
      if (r && r.build > CURRENT_BUILD) { setDismissed(false); return 'available'; }
      return 'latest';
    },
    checking,
  };
}

export const usePwaUpdate = isNative ? useNativeUpdate : useWebUpdate;

/** Small floating banner shown when a new version has been downloaded and is waiting. */
export function UpdateBanner({ show, onUpdate, onDismiss }: { show: boolean; onUpdate: () => Promise<void>; onDismiss: () => void }) {
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!show) setBusy(false); }, [show]);
  if (!show) return null;
  return (
    <div role="status" aria-live="polite"
      className="anim-rise fixed inset-x-0 bottom-24 z-40 flex justify-center px-3 md:bottom-6">
      <div className="flex w-full max-w-md items-center gap-3 rounded-2xl border border-line bg-surface/95 p-3 pl-4 shadow-xl shadow-black/25 backdrop-blur-lg">
        <RefreshCw size={18} className={`shrink-0 text-brand ${busy ? 'animate-spin' : ''}`} />
        <p className="flex-1 text-sm">A new version of SafeBunk is available!</p>
        <button
          disabled={busy}
          onClick={() => { setBusy(true); void onUpdate(); }}
          className="rounded-xl bg-brand-solid px-3 py-1.5 text-sm font-medium text-white transition hover:bg-green-500 active:scale-95 disabled:opacity-60">
          {busy ? 'Updating…' : 'Update Now'}
        </button>
        <button onClick={onDismiss} aria-label="Dismiss" className="rounded-md p-1 text-muted hover:text-fg"><X size={16} /></button>
      </div>
    </div>
  );
}
