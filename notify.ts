/** Notification helpers for both runtimes: browser/PWA (Notification API) and the Android app (Capacitor Local Notifications). */
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { PlannedNotice } from './notifyRules';
import type { AttendanceStatus } from './attendanceEngine';

export type Perm = NotificationPermission | 'unsupported';

export const isNative = Capacitor.isNativePlatform();
export const notifySupported = () => isNative || (typeof window !== 'undefined' && 'Notification' in window);

/** Synchronous read: web only. On Android use `getPermission()`. */
export const permission = (): Perm =>
  isNative ? 'default' : typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported';

const fromNative = (s: string): Perm => (s === 'granted' ? 'granted' : s === 'denied' ? 'denied' : 'default');

export async function getPermission(): Promise<Perm> {
  if (!isNative) return permission();
  try { return fromNative((await LocalNotifications.checkPermissions()).display); } catch { return 'unsupported'; }
}

/** Must be called from a click handler (browsers block permission prompts otherwise). */
export async function askPermission(): Promise<Perm> {
  if (isNative) {
    try { return fromNative((await LocalNotifications.requestPermissions()).display); } catch { return 'unsupported'; }
  }
  if (!notifySupported()) return 'unsupported';
  try { return await Notification.requestPermission(); } catch { return Notification.permission; }
}

const CHANNEL = 'bunksafe';
let channelReady = false;
async function ensureChannel() {
  if (channelReady || !isNative) return;
  try {
    await LocalNotifications.createChannel({ id: CHANNEL, name: 'Attendance reminders & alerts', importance: 4, vibration: true });
  } catch { /* channels are Android 8+ only; ignore elsewhere */ }
  channelReady = true;
}

const CLASS_TYPE = 'CLASS';
let actionsReady = false;
/** Registers the Present / Absent / Cancelled buttons shown on per-class notifications. */
async function ensureActions() {
  if (actionsReady || !isNative) return;
  try {
    await LocalNotifications.registerActionTypes({ types: [{ id: CLASS_TYPE, actions: [
      { id: 'present', title: 'Present' }, { id: 'absent', title: 'Absent' }, { id: 'cancelled', title: 'Cancelled' },
    ] }] });
    actionsReady = true;
  } catch { /* buttons are optional: the notification still shows */ }
}

export interface ClassAction { status: Extract<AttendanceStatus, 'present' | 'absent' | 'cancelled'>; date: string; slotId: string; subjectId: string }

/**
 * Calls `cb` when a button on a class notification is tapped. Android delivers taps that opened the app
 * from a closed state as soon as this listener is attached. Returns the unsubscribe function.
 */
export async function listenClassActions(cb: (a: ClassAction) => void): Promise<() => void> {
  if (!isNative) return () => {};
  await ensureActions();
  const h = await LocalNotifications.addListener('localNotificationActionPerformed', (ev) => {
    const x = ev.notification?.extra as { date?: string; slotId?: string; subjectId?: string } | undefined;
    const status = ev.actionId;
    if ((status === 'present' || status === 'absent' || status === 'cancelled') && x?.date && x.slotId && x.subjectId) {
      cb({ status, date: x.date, slotId: x.slotId, subjectId: x.subjectId });
    }
  });
  return () => { void h.remove(); };
}

/** Show a notification right now. */
export async function showNotice(title: string, body: string, tag = 'bunksafe'): Promise<boolean> {
  if (isNative) {
    try {
      await ensureChannel();
      await LocalNotifications.schedule({ notifications: [{
        id: Math.floor(Math.random() * 2_000_000_000) + 10_000, title, body, channelId: CHANNEL, smallIcon: 'ic_stat_icon',
      }] });
      return true;
    } catch { return false; }
  }
  if (permission() !== 'granted') return false;
  const opts: NotificationOptions = { body, tag, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: '/' } };
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) { await reg.showNotification(title, opts); return true; }
    new Notification(title, opts);
    return true;
  } catch { return false; }
}

/** Android: replace everything pending with `notices` (the OS then fires them even if the app is closed). */
export async function applyPlan(notices: PlannedNotice[]): Promise<void> {
  if (!isNative) return;
  try {
    await ensureChannel();
    await ensureActions();
    const { notifications } = await LocalNotifications.getPending();
    if (notifications.length) await LocalNotifications.cancel({ notifications: notifications.map((n) => ({ id: n.id })) });
    if (!notices.length) return;
    await LocalNotifications.schedule({ notifications: notices.map((n) => ({
      id: n.id, title: n.title, body: n.body, channelId: CHANNEL, smallIcon: 'ic_stat_icon',
      schedule: { at: n.at, allowWhileIdle: true },
      ...(n.target ? { actionTypeId: CLASS_TYPE, extra: n.target } : {}),
    })) });
  } catch { /* scheduling is best-effort; the next app open re-plans */ }
}

/** Ask the browser to wake the service worker periodically (installed Chromium PWAs only; harmless elsewhere). */
export async function registerBackgroundCheck(): Promise<boolean> {
  if (isNative) return false;
  try {
    const reg = await navigator.serviceWorker?.ready;
    const ps = (reg as unknown as { periodicSync?: { register: (t: string, o: { minInterval: number }) => Promise<void> } } | undefined)?.periodicSync;
    if (!ps) return false;
    await ps.register('bunksafe-check', { minInterval: 60 * 60 * 1000 });
    return true;
  } catch { return false; }
}

export const isIOS = () => !isNative && /iphone|ipad|ipod/i.test(navigator.userAgent);
export const isStandalone = () =>
  isNative || window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
