import { useCallback, useEffect, useRef, useState } from 'react';
import { getDailyScheduleWithOverrides } from '../lib/attendanceEngine';
import { resolveFollow } from '../lib/dayRules';
import { dayOptions } from '../lib/customEvents';
import { listenClassActions, type ClassAction } from '../lib/notify';
import { takeWidgetActions } from '../lib/widget';
import type { Data } from './useAttendance';

const LABEL = { present: 'present', absent: 'absent', cancelled: 'cancelled' } as const;

/**
 * Applies taps on the Present / Absent / Cancelled buttons of class notifications.
 * Taps that arrive before the data has loaded (app opened from the notification) wait in a queue.
 * Mount once, in the dashboard. Returns a short confirmation message to show.
 */
export function useNotificationActions(d: Data) {
  const [notice, setNotice] = useState<string | null>(null);
  const queue = useRef<ClassAction[]>([]);
  const dRef = useRef(d);
  dRef.current = d;

  const drain = useCallback(() => {
    const cur = dRef.current;
    if (cur.loading || !cur.semester) return;
    while (queue.current.length) {
      const a = queue.current.shift()!;
      const f = resolveFollow(a.date, cur.weekdayRules, cur.dateOverrides);
      const sch = getDailyScheduleWithOverrides(a.date, cur.slots, cur.logs, dayOptions(a.date, f, cur.events, cur.holidays));
      const entry = sch.entries.find((e) => e.slotId === a.slotId);
      const name = cur.subjects.find((s) => s.id === a.subjectId)?.name ?? 'That class';
      if (!entry) { setNotice(`${name} is no longer in your timetable, so nothing was marked.`); continue; }
      if (entry.status === a.status) { setNotice(`${name} was already marked ${LABEL[a.status]}.`); continue; }
      void cur.setStatus(entry, a.date, a.status);
      setNotice(`Marked ${name} as ${LABEL[a.status]}.`);
    }
  }, []);

  useEffect(() => {
    let dead = false;
    let off = () => {};
    void listenClassActions((a) => { queue.current.push(a); drain(); }).then((f) => { if (dead) f(); else off = f; });
    return () => { dead = true; off(); };
  }, [drain]);

  // Marks tapped on the home-screen widget wait natively until the app is next opened or brought back.
  useEffect(() => {
    const pull = async () => {
      const list = await takeWidgetActions();
      if (list.length) { queue.current.push(...list); drain(); }
    };
    void pull();
    const onShow = () => { if (document.visibilityState === 'visible') void pull(); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [drain]);

  useEffect(() => { drain(); }, [d.loading, d.semester, drain]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);

  return { notice, dismiss: () => setNotice(null) };
}
