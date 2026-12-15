/**
 * Pure notification rules. No DOM / service-worker APIs here, so the exact same code runs in
 * the page, inside the service worker and in unit tests.
 */
import {
  calculateSubjectStats, getDailyScheduleWithOverrides, toISODate,
  type AttendanceLog, type SubjectConfig, type TimetableSlot,
  adjustmentOf,
} from './attendanceEngine';
import { resolveFollow, type DateOverride, type WeekdayRule } from './dayRules';
import { dayOptions, logsWithEventOD, type CustomEvent } from './customEvents';
import type { Holiday } from './holidays';

export interface NotifyPrefs {
  /** Master switch (also requires browser permission = granted). */
  enabled: boolean;
  /** Daily "you have not tracked today" reminder. */
  reminder: boolean;
  /** 'HH:MM' local time. Default 20:00. */
  reminderTime: string;
  /** Low attendance / FOS alerts. */
  alerts: boolean;
  /** Android: one notification per class, with Present / Absent / Cancelled buttons. */
  classReminder: boolean;
  /** Minutes before the class starts (0 = at the start). */
  classLeadMin: number;
}
export const DEFAULT_PREFS: NotifyPrefs = {
  enabled: false, reminder: true, reminderTime: '20:00', alerts: true, classReminder: false, classLeadMin: 10,
};

/** Alert once a subject is within this many % points ABOVE its FOS target (min 75 + FOS 5 -> alert at <= 81%). */
export const NEAR_FOS_MARGIN = 1;

export type AlertLevel = 'FOS' | 'MIN';
export interface AlertItem { subjectId: string; name: string; pct: number; min: number; target: number; level: AlertLevel }

/** Everything the notifier needs, small enough to hand to the service worker via IndexedDB. */
export interface Snapshot {
  /** Local calendar day this snapshot describes, 'YYYY-MM-DD'. */
  date: string;
  /** Classes scheduled today that are not marked yet (cancelled ones excluded). */
  unmarked: number;
  /** Classes scheduled today (cancelled ones excluded). */
  total: number;
  alerts: AlertItem[];
  updatedAt: number;
}

export interface SnapshotInput {
  subjects: ReadonlyArray<SubjectConfig & { id: string; name: string }>;
  slots: ReadonlyArray<TimetableSlot>;
  logs: ReadonlyArray<AttendanceLog>;
  weekdayRules: ReadonlyArray<WeekdayRule>;
  dateOverrides: ReadonlyArray<DateOverride>;
  /** Custom events: a slot an event took over is not a class you still have to mark. */
  events?: ReadonlyArray<CustomEvent>;
  /** Date-range holidays: classes that are not marked on those dates are not "unmarked". */
  holidays?: ReadonlyArray<Holiday>;
}

/** Scheduled (non-cancelled) vs unmarked classes for one calendar day, honouring swapped days and working Saturdays. */
export function dayCounts(iso: string, input: SnapshotInput): { total: number; unmarked: number } {
  const follow = resolveFollow(iso, input.weekdayRules, input.dateOverrides);
  const schedule = getDailyScheduleWithOverrides(iso, input.slots, input.logs, dayOptions(iso, follow, input.events, input.holidays));
  const live = schedule.entries.filter((e) => !e.isCancelled);
  return { total: live.length, unmarked: live.filter((e) => e.status === 'unmarked').length };
}

/** Subjects that are below their minimum, or within NEAR_FOS_MARGIN of their FOS target. Worst first. */
export function computeAlerts(input: SnapshotInput): AlertItem[] {
  const statLogs = logsWithEventOD(input.logs, input.events ?? [], input.slots);
  const alerts: AlertItem[] = [];
  for (const s of input.subjects) {
    const st = calculateSubjectStats(
      statLogs.filter((l) => l.subject_id === s.id),
      s.min_attendance_pct, s.fos_buffer_pct, { slotWeight: s.slot_weight, ...adjustmentOf(s) },
    );
    if (!st.hasData) continue;
    const pct = st.currentPercentage;
    if (pct < st.minPct) {
      alerts.push({ subjectId: s.id, name: s.name, pct, min: st.minPct, target: st.targetWithFoS, level: 'MIN' });
    } else if (pct < 100 && pct <= st.targetWithFoS + NEAR_FOS_MARGIN) {
      alerts.push({ subjectId: s.id, name: s.name, pct, min: st.minPct, target: st.targetWithFoS, level: 'FOS' });
    }
  }
  return alerts.sort((a, b) => (a.level === b.level ? a.pct - b.pct : a.level === 'MIN' ? -1 : 1));
}

export function buildSnapshot(input: SnapshotInput, now: Date = new Date()): Snapshot {
  const statLogs = logsWithEventOD(input.logs, input.events ?? [], input.slots);
  const today = toISODate(now);
  const { total, unmarked } = dayCounts(today, input);
  return { date: today, unmarked, total, alerts: computeAlerts(input), updatedAt: now.getTime() };
}

export interface DueNotice { key: string; title: string; body: string; tag: string }

const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 20) * 60 + (Number.isFinite(m) ? m : 0);
};
const r1 = (n: number) => String(Math.round(n * 10) / 10);

const alertKey = (date: string, alerts: ReadonlyArray<AlertItem>) =>
  `${date}:alerts:${alerts.map((a) => `${a.subjectId}${a.level}`).join(',')}`;

function alertText(alerts: ReadonlyArray<AlertItem>): { title: string; body: string } {
  const below = alerts.filter((a) => a.level === 'MIN');
  const near = alerts.filter((a) => a.level === 'FOS');
  const fmt = (xs: AlertItem[]) => xs.map((a) => `${a.name} ${r1(a.pct)}%`).join(', ');
  const parts: string[] = [];
  if (below.length) parts.push(`Below minimum: ${fmt(below)}`);
  if (near.length) parts.push(`Near your safety limit: ${fmt(near)}`);
  return {
    title: below.length ? 'Attendance below minimum' : 'Attendance nearing your limit',
    body: parts.join('. ') + '.',
  };
}

export const REMINDER_BODY = "Today's attendance not tracked! Keep your streak safe.";

/**
 * Which notifications should fire right now? `sent` holds dedupe keys already shown, so each
 * notification appears at most once per day (alerts again only if the set of flagged subjects changes).
 */
export function dueNotifications(
  snap: Snapshot | null, prefs: NotifyPrefs, sent: Readonly<Record<string, true>>, now: Date = new Date(),
): DueNotice[] {
  if (!snap || !prefs.enabled) return [];
  const today = toISODate(now);
  if (snap.date !== today) return []; // stale snapshot (app not opened today): never guess
  const out: DueNotice[] = [];

  if (prefs.reminder && snap.total > 0 && snap.unmarked > 0) {
    const key = `${today}:reminder`;
    if (!sent[key] && now.getHours() * 60 + now.getMinutes() >= minutesOf(prefs.reminderTime)) {
      out.push({ key, tag: 'bunksafe-reminder', title: 'BunkSafe',
        body: REMINDER_BODY });
    }
  }

  if (prefs.alerts && snap.alerts.length) {
    const key = alertKey(today, snap.alerts);
    if (!sent[key]) out.push({ key, tag: 'bunksafe-alert', ...alertText(snap.alerts) });
  }
  return out;
}

/** Drop dedupe keys from earlier days so the store never grows (today's and future days' are kept). */
export function pruneSent(sent: Record<string, true>, now: Date = new Date()): Record<string, true> {
  const today = toISODate(now);
  return Object.fromEntries(Object.entries(sent).filter(([k]) => k.slice(0, 10) >= today));
}

// ---------------------------------------------------------------------------
// Native (Android) planning: the OS fires the notifications, so we schedule ahead.
// ---------------------------------------------------------------------------
export const ALERT_HOUR = 8;
/** Which class a per-class notification is about; handed back when a button is tapped. */
export interface ClassTarget { date: string; slotId: string; subjectId: string }
export interface PlannedNotice { id: number; at: Date; title: string; body: string; tag: string; target?: ClassTarget }

/** Per-class reminders are planned this many days ahead (Android limits how many alarms an app may hold). */
export const CLASS_DAYS = 7;
export const CLASS_ID_BASE = 100_000;
export interface Plan { notices: PlannedNotice[]; markSent: string[] }

const atTime = (iso: string, minutes: number): Date => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60, 0, 0);
};
const addDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/**
 * What to hand the OS scheduler. Re-run (cancel everything pending, schedule the plan) whenever the data changes or the app opens.
 *  - Reminder: 14 days ahead at `reminderTime` on days that have classes. Today's is only kept while classes are still unmarked.
 *    Marking attendance means opening the app, which re-plans and drops today's reminder.
 *  - Alerts: 8:00 AM daily for 7 days while a subject is near/below its limit; if the set of flagged subjects
 *    changes after 8 AM, one alert fires right away (deduped through `sent`).
 */
export function planNotifications(
  input: SnapshotInput, prefs: NotifyPrefs, sent: Readonly<Record<string, true>>, now: Date = new Date(), horizonDays = 14,
): Plan {
  const notices: PlannedNotice[] = [];
  const markSent: string[] = [];
  if (!prefs.enabled) return { notices, markSent };

  if (prefs.reminder) {
    for (let i = 0; i < horizonDays; i++) {
      const iso = toISODate(addDays(now, i));
      const at = atTime(iso, minutesOf(prefs.reminderTime));
      if (at.getTime() <= now.getTime()) continue;
      const c = dayCounts(iso, input);
      if (i === 0 ? c.unmarked === 0 : c.total === 0) continue;
      notices.push({ id: 1000 + i, at, tag: 'bunksafe-reminder', title: 'BunkSafe', body: REMINDER_BODY });
    }
  }

  if (prefs.classReminder) {
    const lead = Number.isFinite(prefs.classLeadMin) ? Math.max(0, Math.round(prefs.classLeadMin)) : 10;
    const names = new Map(input.subjects.map((x) => [x.id, x.name]));
    for (let i = 0; i < Math.min(horizonDays, CLASS_DAYS); i++) {
      const iso = toISODate(addDays(now, i));
      const f = resolveFollow(iso, input.weekdayRules, input.dateOverrides);
      const sch = getDailyScheduleWithOverrides(iso, input.slots, input.logs, dayOptions(iso, f, input.events, input.holidays));
      sch.entries.forEach((e, idx) => {
        // only classes from the timetable that are still unmarked; a marked or cancelled class needs no nudge
        if (idx >= 100 || e.source !== 'TIMETABLE' || !e.slotId || !e.startTime || e.isCancelled || e.status !== 'unmarked') return;
        const at = atTime(iso, minutesOf(e.startTime) - lead);
        if (at.getTime() <= now.getTime()) return;
        notices.push({
          id: CLASS_ID_BASE + i * 100 + idx, at, tag: 'bunksafe-class',
          title: names.get(e.subjectId) ?? 'Class',
          body: `Class at ${e.startTime}. Mark your attendance:`,
          target: { date: iso, slotId: e.slotId, subjectId: e.subjectId },
        });
      });
    }
  }

  if (prefs.alerts) {
    const alerts = computeAlerts(input);
    if (alerts.length) {
      const text = alertText(alerts);
      for (let i = 0; i < 7; i++) {
        const iso = toISODate(addDays(now, i));
        const key = alertKey(iso, alerts);
        const at = atTime(iso, ALERT_HOUR * 60);
        if (at.getTime() > now.getTime()) {
          notices.push({ id: 2000 + i, at, tag: 'bunksafe-alert', ...text });
          markSent.push(key);
        } else if (i === 0 && !sent[key]) {
          notices.push({ id: 2000, at: new Date(now.getTime() + 2000), tag: 'bunksafe-alert', ...text });
          markSent.push(key);
        }
      }
    }
  }
  return { notices, markSent };
}
