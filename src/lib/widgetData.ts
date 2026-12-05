/**
 * widgetData.ts: what the Android home-screen widget shows.
 * Pure. The widget is drawn natively from this small JSON, so it works with the app closed. The
 * numbers come from the same engine as the Today tab; only classes that sit in a timetable slot are
 * listed, because those are the ones a tap can mark (the app finds them again by slot id).
 */
import {
  calculateOverallStats, getDailyScheduleWithOverrides, toISODate,
  type AttendanceStatus,
} from './attendanceEngine';
import { dayOptions, logsWithEventOD } from './customEvents';
import { resolveFollow } from './dayRules';
import { holidayOn } from './holidays';
import type { SnapshotInput } from './notifyRules';

export interface WidgetClass {
  slotId: string;
  subjectId: string;
  /** 'HH:MM' */
  time: string;
  name: string;
  status: AttendanceStatus | 'unmarked';
}
export interface WidgetPayload {
  /** The day this describes. The widget shows "open the app" once the date has passed. */
  date: string;
  label: string;
  /** Overall percentage (pooled, OD not counted), or null before any data. */
  overall: number | null;
  /** Holiday name when today is inside a holiday range. */
  note: string | null;
  classes: WidgetClass[];
}

export const EMPTY_WIDGET: WidgetPayload = { date: '', label: '', overall: null, note: null, classes: [] };

export function buildWidgetPayload(input: SnapshotInput, now: Date = new Date()): WidgetPayload {
  const iso = toISODate(now);
  const follow = resolveFollow(iso, input.weekdayRules, input.dateOverrides);
  const sch = getDailyScheduleWithOverrides(iso, input.slots, input.logs, dayOptions(iso, follow, input.events, input.holidays));
  const nameOf = (id: string) => input.subjects.find((s) => s.id === id)?.name ?? 'Class';

  const statLogs = logsWithEventOD(input.logs, input.events ?? [], input.slots);
  const overall = calculateOverallStats(
    input.subjects.map((s) => ({ subject: s, logs: statLogs.filter((l) => l.subject_id === s.id) })), false,
  ).overall.pooledPercentage;

  return {
    date: iso,
    label: now.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
    overall: overall === null ? null : Math.round(overall * 10) / 10,
    note: holidayOn(input.holidays ?? [], iso)?.label || (holidayOn(input.holidays ?? [], iso) ? 'Holiday' : null),
    classes: sch.entries
      // a holiday skips the classes you did not mark; there is nothing to tap on them
      .filter((e) => e.slotId && e.startTime && !(e.status === 'unmarked' && e.isCancelled))
      .map((e) => ({ slotId: e.slotId as string, subjectId: e.subjectId, time: e.startTime as string, name: nameOf(e.subjectId), status: e.status })),
  };
}
