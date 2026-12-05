import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Data } from './useAttendance';
import {
  DEFAULT_PREFS, buildSnapshot, dueNotifications, planNotifications, pruneSent,
  type NotifyPrefs, type Snapshot, type SnapshotInput,
} from '../lib/notifyRules';
import { loadPrefs, loadSent, saveSent, savePrefs, saveSnapshot } from '../lib/notifyStore';
import { applyPlan, askPermission, getPermission, isNative, registerBackgroundCheck, showNotice, type Perm } from '../lib/notify';

const TICK_MS = 60_000;

/**
 * Web/PWA: checks every minute while the app is open (+ the service worker in the background).
 * Android app: schedules the next two weeks of reminders/alerts with the OS, so they fire with the app closed.
 * Mount once, in the dashboard.
 */
export function useNotifier(d: Data) {
  const [prefs, setPrefsState] = useState<NotifyPrefs>(DEFAULT_PREFS);
  const [perm, setPerm] = useState<Perm>('default');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [permLoaded, setPermLoaded] = useState(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const permRef = useRef(perm);
  permRef.current = perm;
  const ready = prefsLoaded && permLoaded;

  useEffect(() => { void loadPrefs().then((p) => { setPrefsState(p); setPrefsLoaded(true); }); }, []);
  useEffect(() => { void getPermission().then((p) => { setPerm(p); setPermLoaded(true); }); }, []);

  const input: SnapshotInput = useMemo(() => ({
    subjects: d.subjects, slots: d.slots, logs: d.logs, events: d.events, holidays: d.holidays, weekdayRules: d.weekdayRules, dateOverrides: d.dateOverrides,
  }), [d.subjects, d.slots, d.logs, d.events, d.holidays, d.weekdayRules, d.dateOverrides]);
  const inputRef = useRef(input);
  inputRef.current = input;

  /** One evaluation pass: web = show whatever is due now; Android = re-plan the OS schedule. */
  const sync = useCallback(async () => {
    const now = new Date();
    const inp = inputRef.current;
    const snap = buildSnapshot(inp, now);
    setSnapshot(snap);
    const sent = pruneSent(await loadSent(), now);
    if (isNative) {
      if (permRef.current !== 'granted') return;
      const plan = planNotifications(inp, prefsRef.current, sent, now);
      await applyPlan(plan.notices);
      plan.markSent.forEach((k) => { sent[k] = true; });
    } else {
      await saveSnapshot(snap); // the service worker reads this when the app is closed
      if (permRef.current === 'granted') {
        for (const n of dueNotifications(snap, prefsRef.current, sent, now)) {
          if (await showNotice(n.title, n.body, n.tag)) sent[n.key] = true;
        }
      }
    }
    await saveSent(sent);
  }, []);

  // Re-evaluate whenever the data, preferences or permission change.
  useEffect(() => {
    if (d.loading || !ready) return;
    void sync();
  }, [d.loading, ready, input, prefs, perm, sync]);

  // Time passes while the app stays open / when the user returns to it.
  useEffect(() => {
    if (!ready) return;
    const id = isNative ? undefined : window.setInterval(() => { if (!d.loading) void sync(); }, TICK_MS);
    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      void getPermission().then(setPerm);
      if (!d.loading) void sync();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => { if (id) window.clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [ready, d.loading, sync]);

  const setPrefs = useCallback((patch: Partial<NotifyPrefs>) => {
    const next = { ...prefsRef.current, ...patch };
    setPrefsState(next);
    void savePrefs(next);
  }, []);

  /** Turn notifications on: asks for permission first (call from a click). */
  const enable = useCallback(async (): Promise<Perm> => {
    const p = permRef.current === 'granted' ? 'granted' : await askPermission();
    setPerm(p);
    if (p === 'granted') {
      setPrefs({ enabled: true });
      void registerBackgroundCheck();
    } else {
      setPrefs({ enabled: false });
    }
    return p;
  }, [setPrefs]);

  const disable = useCallback(() => setPrefs({ enabled: false }), [setPrefs]);

  return { prefs, perm, snapshot, ready, setPrefs, enable, disable };
}
export type Notifier = ReturnType<typeof useNotifier>;
