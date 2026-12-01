import { useState } from 'react';
import { Bell, BellOff, BellRing, Download, RefreshCw } from 'lucide-react';
import type { Notifier } from '../hooks/useNotifier';
import { isIOS, isNative, isStandalone, showNotice } from '../lib/notify';
import { btnGhost, card, inputCls } from './ui';

export default function NotificationSettings({ n, onCheckUpdate, checking }: {
  n: Notifier; onCheckUpdate: () => Promise<string>; checking: boolean;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  const [upd, setUpd] = useState<string | null>(null);
  const on = n.prefs.enabled && n.perm === 'granted';
  const iosNeedsInstall = isIOS() && !isStandalone();

  const toggle = async () => {
    setMsg(null);
    if (on) { n.disable(); return; }
    const p = await n.enable();
    if (p === 'denied') setMsg('Notifications are blocked. Allow them in your browser/site settings, then try again.');
    if (p === 'unsupported') setMsg('This browser does not support notifications.');
  };

  const test = async () => {
    setMsg(null);
    if (n.perm !== 'granted') {
      const p = await n.enable();
      if (p !== 'granted') { setMsg('Permission was not granted, so no test could be shown.'); return; }
    }
    const ok = await showNotice('BunkSafe test', 'Notifications are working! 🎉', 'bunksafe-test');
    setMsg(ok ? 'Test sent. Check your notification shade.' : 'Could not show the notification. Check your system notification settings.');
  };

  return (
    <div className={`${card} space-y-4`}>
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Bell size={16} /> Notifications</h2>

      {iosNeedsInstall && (
        <p className="rounded-xl bg-amber-100 p-3 text-xs text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
          On iPhone/iPad, notifications only work after you add BunkSafe to your Home Screen (Share → Add to Home Screen), then open it from there.
        </p>
      )}

      <label className="flex items-center justify-between gap-3">
        <span className="text-sm">Enable notifications
          <span className="block text-xs text-muted">
            {n.perm === 'denied' ? 'Blocked in browser settings' : n.perm === 'unsupported' ? 'Not supported here' : on ? 'On' : 'Off'}
          </span>
        </span>
        <button role="switch" aria-checked={on} onClick={toggle} disabled={n.perm === 'unsupported'}
          className={`relative h-6 w-11 rounded-full transition ${on ? 'bg-brand-solid' : 'bg-subtle border border-line'} disabled:opacity-50`}>
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
        </button>
      </label>

      <div className={`space-y-3 ${on ? '' : 'pointer-events-none opacity-50'}`}>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Daily reminder <span className="block text-xs text-muted">If today's classes aren't marked</span></span>
          <span className="flex items-center gap-2">
            <input type="time" aria-label="Reminder time" className={`${inputCls} !w-28`} value={n.prefs.reminderTime}
              disabled={!n.prefs.reminder} onChange={(e) => e.target.value && n.setPrefs({ reminderTime: e.target.value })} />
            <input type="checkbox" className="h-4 w-4 accent-green-600" checked={n.prefs.reminder}
              onChange={(e) => n.setPrefs({ reminder: e.target.checked })} aria-label="Daily reminder" />
          </span>
        </label>
        {isNative && (
          <div className="space-y-1">
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>Class reminders <span className="block text-xs text-muted">Present / Absent / Cancelled buttons on each class</span></span>
              <span className="flex items-center gap-2">
                <select aria-label="When to remind" className={`${inputCls} !w-32`} value={n.prefs.classLeadMin}
                  disabled={!n.prefs.classReminder} onChange={(e) => n.setPrefs({ classLeadMin: Number(e.target.value) })}>
                  {[0, 5, 10, 15, 30].map((m) => <option key={m} value={m}>{m ? `${m} min before` : 'At start'}</option>)}
                </select>
                <input type="checkbox" className="h-4 w-4 accent-green-600" checked={n.prefs.classReminder}
                  onChange={(e) => n.setPrefs({ classReminder: e.target.checked })} aria-label="Class reminders" />
              </span>
            </label>
            <p className="text-xs text-muted">Tapping a button briefly opens BunkSafe to save your answer. Planned a week ahead; classes you have already marked are skipped.</p>
          </div>
        )}
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Low attendance alerts <span className="block text-xs text-muted">Near your FOS target or below the minimum</span></span>
          <input type="checkbox" className="h-4 w-4 accent-green-600" checked={n.prefs.alerts}
            onChange={(e) => n.setPrefs({ alerts: e.target.checked })} aria-label="Low attendance alerts" />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button className={btnGhost} onClick={test}><BellRing size={16} /> Test Notification</button>
        {on && <button className={btnGhost} onClick={toggle}><BellOff size={16} /> Turn off</button>}
      </div>
      {msg && <p role="status" className="text-xs text-muted">{msg}</p>}
      <p className="text-xs text-muted">
        {isNative
          ? 'Reminders are scheduled on your phone for the next two weeks and refreshed every time you open BunkSafe, so they arrive even when the app is closed. If your phone aggressively kills apps (battery saver, some Xiaomi/Oppo/Vivo/Realme models), allow BunkSafe to run in the background.'
          : 'Reminders are checked while BunkSafe is open and, on installed Android/desktop Chrome apps, periodically in the background. They are not guaranteed to arrive exactly on time when the app is closed.'}
      </p>

      <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
        <span className="flex items-center gap-2 text-sm"><Download size={16} /> App version</span>
        <button className={btnGhost} disabled={checking}
          onClick={async () => setUpd(await onCheckUpdate())}>
          <RefreshCw size={16} className={checking ? 'animate-spin' : ''} /> Check for updates
        </button>
      </div>
      {upd && <p role="status" className="text-xs text-muted">{upd}</p>}
    </div>
  );
}

/** One-time gentle prompt shown on the dashboard. */
export function NotifyWelcome({ n, onDismiss }: { n: Notifier; onDismiss: () => void }) {
  return (
    <div className="mx-auto mt-3 flex max-w-5xl items-center gap-3 rounded-2xl border border-line bg-surface p-3 text-sm shadow-sm">
      <Bell size={18} className="shrink-0 text-brand" />
      <p className="flex-1">Get a nudge if you forget to mark attendance, and a warning before you dip near your limit.</p>
      <button className="rounded-xl bg-brand-solid px-3 py-1.5 text-xs font-medium text-white active:scale-95"
        onClick={async () => { await n.enable(); onDismiss(); }}>Turn on</button>
      <button className="text-xs text-muted hover:text-fg" onClick={onDismiss}>Not now</button>
    </div>
  );
}
