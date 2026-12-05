/**
 * customEvents.ts
 * ---------------------------------------------------------------------------
 * Things that happen on a college day but are not a subject: an industrial visit, sports, a free
 * session, a break, a seminar... You log them to remember what happened and whether you were there.
 *
 *  - An event is NEVER counted in any subject's attendance percentage.
 *  - An event may take the place of one or more timetable slots (`slot_ids`; a whole-day industrial
 *    visit takes them all). Those slots disappear from the day's class list, so they are never
 *    "unmarked" and never trigger a reminder.
 *  - Otherwise it is an extra item on the day, optionally with a start time.
 *  - `counts_as_od`: when you were away on duty, the slots the event took over count as OD for
 *    their subjects (status 'od_pending', so the usual "count OD as attended" setting applies).
 * Pure: no I/O, no framework imports.
 */
import type { AttendanceLog, DailySchedule, ScheduleEntry, ScheduleOptions, TimetableSlot } from './attendanceEngine';
import { slotActiveOn } from './attendanceEngine';
import type { ResolvedFollow } from './dayRules';
import { holidayOn, type Holiday } from './holidays';

export type EventKind = 'visit' | 'sports' | 'free' | 'break' | 'seminar' | 'other';
export type EventStatus = 'present' | 'absent';

export interface CustomEvent {
  id: string;
  /** 'YYYY-MM-DD' */
  date: string;
  title: string;
  kind: EventKind;
  status: EventStatus;
  /** The timetable slots this event took over (empty = an extra item on the day). */
  slot_ids: string[];
  /** The classes of those slots count as OD for their subjects. Needs at least one slot. */
  counts_as_od: boolean;
  /** 'HH:MM'. Only meaningful for events that do not take over a slot. */
  start_time: string | null;
  notes: string | null;
}
export type NewEvent = Omit<CustomEvent, 'id'>;

export const EVENT_KINDS: ReadonlyArray<{ kind: EventKind; label: string }> = [
  { kind: 'visit', label: 'Industrial visit' },
  { kind: 'sports', label: 'Sports' },
  { kind: 'free', label: 'Free session' },
  { kind: 'break', label: 'Break' },
  { kind: 'seminar', label: 'Seminar' },
  { kind: 'other', label: 'Other' },
];
export const EVENT_KIND_IDS: ReadonlyArray<string> = EVENT_KINDS.map((k) => k.kind);

export const isEventKind = (v: unknown): v is EventKind => typeof v === 'string' && EVENT_KIND_IDS.includes(v);
export const kindLabel = (k: string): string => EVENT_KINDS.find((x) => x.kind === k)?.label ?? 'Event';

const normTime = (t: string | null | undefined): string | null => (t ? t.slice(0, 5) : null);

/** Cleans a row coming from the database (Postgres returns times as 'HH:MM:SS'). */
export function normalizeEvent(row: Record<string, unknown>): CustomEvent {
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    id: String(row.id),
    date: String(row.date).slice(0, 10),
    title: str(row.title) ?? '',
    kind: isEventKind(row.kind) ? row.kind : 'other',
    status: row.status === 'absent' ? 'absent' : 'present',
    // `slot_ids` is the current column; `slot_id` is what databases without migration 004 have
    slot_ids: Array.isArray(row.slot_ids)
      ? row.slot_ids.filter((x): x is string => typeof x === 'string')
      : str(row.slot_id) ? [str(row.slot_id) as string] : [],
    counts_as_od: row.counts_as_od === true,
    start_time: normTime(str(row.start_time)),
    notes: str(row.notes),
  };
}

/** Events of one date. */
export const eventsOn = (events: ReadonlyArray<CustomEvent>, iso: string): CustomEvent[] =>
  events.filter((e) => e.date.slice(0, 10) === iso);

/**
 * The options every `getDailyScheduleWithOverrides` call for `iso` needs: which weekday's timetable
 * the date follows, which slots events have taken over, and whether the date is inside a holiday.
 */
export function dayOptions(
  iso: string,
  follow: ResolvedFollow,
  events: ReadonlyArray<CustomEvent> = [],
  holidays: ReadonlyArray<Holiday> = [],
): ScheduleOptions {
  const skip = eventsOn(events, iso).flatMap((e) => e.slot_ids);
  return {
    ...(follow.follows === null ? {} : { followDayOverrides: { [iso]: follow.follows } }),
    ...(skip.length ? { skipSlotIds: skip } : {}),
    ...(holidayOn(holidays, iso) ? { holidays: [iso] } : {}),
  };
}

/**
 * `logs` plus one OD record for every timetable slot an "counts as OD" event took over. Use this
 * (not the raw logs) for every percentage, so OD events and the rest of the app agree.
 */
export function logsWithEventOD(
  logs: ReadonlyArray<AttendanceLog>,
  events: ReadonlyArray<CustomEvent>,
  slots: ReadonlyArray<TimetableSlot>,
): AttendanceLog[] {
  const extra: AttendanceLog[] = [];
  for (const e of events) {
    if (!e.counts_as_od || e.status !== 'present') continue;
    const day = e.date.slice(0, 10);
    const dow = new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)).getDay();
    for (const id of e.slot_ids) {
      const slot = slots.find((s) => s.id === id);
      // a slot that was deleted, or that does not run on that weekday/date, is not a class that day
      if (!slot || slot.day_of_week !== dow || !slotActiveOn(slot, day)) continue;
      extra.push({ subject_id: slot.subject_id, date: day, status: 'od_pending', is_override: false, slot_id: slot.id });
    }
  }
  return extra.length ? [...logs, ...extra] : (logs as AttendanceLog[]);
}

export type DayRow =
  | { type: 'class'; key: string; entry: ScheduleEntry }
  | {
      type: 'event'; key: string; event: CustomEvent;
      /** Start time to show: the event's own, else the slot it took over. */
      time: string | null;
      /** Subjects of the timetable slots this event replaced (on this day), in time order. */
      replacesSubjectIds: string[];
    };

/**
 * Classes and events of one day in one list, in time order. Entries without a time (extra classes,
 * untimed events) keep their order and go last.
 */
export function mergeDayRows(
  schedule: DailySchedule,
  events: ReadonlyArray<CustomEvent>,
  slots: ReadonlyArray<TimetableSlot>,
): DayRow[] {
  const rows: DayRow[] = schedule.entries.map((entry) => ({ type: 'class', key: entry.key, entry }));
  for (const event of eventsOn(events, schedule.date)) {
    const taken = event.slot_ids
      .map((id) => slots.find((s) => s.id === id))
      .filter((s): s is TimetableSlot => s !== undefined && s.day_of_week === schedule.dayOfWeek)
      .sort((a, b) => a.start_time.localeCompare(b.start_time));
    rows.push({
      type: 'event',
      key: `event:${event.id}`,
      event,
      time: taken.length ? normTime(taken[0].start_time) : normTime(event.start_time),
      replacesSubjectIds: [...new Set(taken.map((s) => s.subject_id))],
    });
  }
  const timeOf = (r: DayRow): string | null => (r.type === 'class' ? r.entry.startTime : r.time);
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const ta = timeOf(a.r);
      const tb = timeOf(b.r);
      if (ta && tb) return ta.localeCompare(tb) || a.i - b.i;
      if (ta) return -1;
      if (tb) return 1;
      return a.i - b.i;
    })
    .map((x) => x.r);
}

export interface EventSummary { total: number; present: number; absent: number }
export function summarizeEvents(events: ReadonlyArray<Pick<CustomEvent, 'status'>>): EventSummary {
  let present = 0;
  for (const e of events) if (e.status === 'present') present++;
  return { total: events.length, present, absent: events.length - present };
}
