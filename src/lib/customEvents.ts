/**
 * customEvents.ts
 * ---------------------------------------------------------------------------
 * Things that happen on a college day but are not a subject: an industrial visit, sports, a free
 * session, a break, a seminar... You log them to remember what happened and whether you were there.
 *
 *  - An event is NEVER counted in any subject's attendance percentage.
 *  - An event may take the place of a timetable slot (`slot_id`). That slot then disappears from the
 *    day's class list, so it is never "unmarked" and never triggers a reminder.
 *  - Otherwise it is an extra item on the day, optionally with a start time.
 * Pure: no I/O, no framework imports.
 */
import type { DailySchedule, ScheduleEntry, ScheduleOptions, TimetableSlot } from './attendanceEngine';
import type { ResolvedFollow } from './dayRules';

export type EventKind = 'visit' | 'sports' | 'free' | 'break' | 'seminar' | 'other';
export type EventStatus = 'present' | 'absent';

export interface CustomEvent {
  id: string;
  /** 'YYYY-MM-DD' */
  date: string;
  title: string;
  kind: EventKind;
  status: EventStatus;
  /** The timetable slot this event took over, if any. */
  slot_id: string | null;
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
    slot_id: str(row.slot_id),
    start_time: normTime(str(row.start_time)),
    notes: str(row.notes),
  };
}

/** Events of one date. */
export const eventsOn = (events: ReadonlyArray<CustomEvent>, iso: string): CustomEvent[] =>
  events.filter((e) => e.date.slice(0, 10) === iso);

/**
 * The options every `getDailyScheduleWithOverrides` call for `iso` needs: which weekday's timetable
 * the date follows, and which slots events have taken over.
 */
export function dayOptions(
  iso: string,
  follow: ResolvedFollow,
  events: ReadonlyArray<CustomEvent> = [],
): ScheduleOptions {
  const skip = eventsOn(events, iso).flatMap((e) => (e.slot_id ? [e.slot_id] : []));
  return {
    ...(follow.follows === null ? {} : { followDayOverrides: { [iso]: follow.follows } }),
    ...(skip.length ? { skipSlotIds: skip } : {}),
  };
}

export type DayRow =
  | { type: 'class'; key: string; entry: ScheduleEntry }
  | {
      type: 'event'; key: string; event: CustomEvent;
      /** Start time to show: the event's own, else the slot it took over. */
      time: string | null;
      /** Subject of the timetable slot this event replaced, if that slot is on this day. */
      replacesSubjectId: string | null;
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
    const slot = event.slot_id ? slots.find((s) => s.id === event.slot_id) : undefined;
    const onThisDay = slot !== undefined && slot.day_of_week === schedule.dayOfWeek;
    rows.push({
      type: 'event',
      key: `event:${event.id}`,
      event,
      time: onThisDay ? normTime(slot.start_time) : normTime(event.start_time),
      replacesSubjectId: onThisDay ? slot.subject_id : null,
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
