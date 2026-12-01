/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { dueNotifications, pruneSent } from './lib/notifyRules';
import { loadPrefs, loadSent, loadSnapshot, saveSent } from './lib/notifyStore';

declare const self: ServiceWorkerGlobalScope;

// ---------------------------------------------------------------- caching
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
// SPA: every navigation gets the cached app shell (Supabase API calls are cross-origin and never touched).
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html')));

// ----------------------------------------------------------------- updates
// registerType 'prompt': a new worker waits until the page sends SKIP_WAITING (the "Update now" button).
self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// ----------------------------------------------------------- notifications
async function runNotifyCheck(): Promise<void> {
  const [prefs, snap, sent] = await Promise.all([loadPrefs(), loadSnapshot(), loadSent()]);
  if (Notification.permission !== 'granted') return;
  const now = new Date();
  const fresh = pruneSent(sent, now);
  for (const n of dueNotifications(snap, prefs, fresh, now)) {
    await self.registration.showNotification(n.title, {
      body: n.body, tag: n.tag, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: '/' },
    });
    fresh[n.key] = true;
  }
  await saveSent(fresh);
}

// Chrome / Edge (installed PWA, best-effort): wakes the worker roughly every few hours with the app closed.
self.addEventListener('periodicsync', (e) => {
  if ((e as Event & { tag?: string }).tag === 'bunksafe-check') {
    (e as ExtendableEvent).waitUntil(runNotifyCheck());
  }
});
// The page can also ask for a check (used right after a snapshot is saved).
self.addEventListener('message', (e) => {
  if (e.data?.type === 'NOTIFY_CHECK') e.waitUntil(runNotifyCheck());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url: string = e.notification.data?.url ?? '/';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = all.find((c) => 'focus' in c);
    if (open) { await open.focus(); return; }
    await self.clients.openWindow(url);
  })());
});
