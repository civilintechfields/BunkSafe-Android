import { useEffect, useState } from 'react';
import { toISODate } from '../lib/attendanceEngine';
import { pushWidget, widgetSupported } from '../lib/widget';
import { buildWidgetPayload } from '../lib/widgetData';
import type { Data } from './useAttendance';

/**
 * Keeps the Android home-screen widget showing today's classes. Mount once, in the dashboard.
 * Taps made on the widget come back through `useNotificationActions`.
 */
export function useWidgetSync(d: Data) {
  // re-send after midnight even if nothing else changed
  const [day, setDay] = useState(() => toISODate(new Date()));
  useEffect(() => {
    if (!widgetSupported) return;
    const t = window.setInterval(() => setDay(toISODate(new Date())), 60_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (!widgetSupported || d.loading) return;
    const t = window.setTimeout(() => {
      void pushWidget(d.semester ? buildWidgetPayload({
        subjects: d.subjects, slots: d.slots, logs: d.logs, events: d.events, holidays: d.holidays,
        weekdayRules: d.weekdayRules, dateOverrides: d.dateOverrides,
      }) : null);
    }, 400);
    return () => window.clearTimeout(t);
  }, [day, d.loading, d.semester, d.subjects, d.slots, d.logs, d.events, d.holidays, d.weekdayRules, d.dateOverrides]);
}
