import { describe, expect, it } from 'vitest';
import {
  dayOptions, eventsOn, mergeDayRows, normalizeEvent, summarizeEvents, kindLabel,
  type CustomEvent,
} from './customEvents';
import {
  calculateSubjectStats, getDailyScheduleWithOverrides,
  type AttendanceLog, type TimetableSlot,
} from './attendanceEngine';

// 2026-11-02 is a Monday
const MON = '2026-11-02';
const slots: TimetableSlot[] = [
  { id: 'm9', day_of_week: 1, start_time: '09:00', subject_id: 'maths' },
  { id: 'p10', day_of_week: 1, start_time: '10:00', subject_id: 'phys' },
  { id: 'c11', day_of_week: 1, start_time: '11:00', subject_id: 'chem' },
];
const ev = (o: Partial<CustomEvent> = {}): CustomEvent => ({
  id: 'e1', date: MON, title: 'Seminar', kind: 'seminar', status: 'present',
  slot_id: null, start_time: null, notes: null, ...o,
});
const none = { follows: null, source: null } as const;

describe('replacing a class (slot_id swap)', () => {
  it('shows the substitute INSIDE the slot: no cancelled original, no extra entry', () => {
    const logs: AttendanceLog[] = [{ subject_id: 'bio', date: MON, status: 'present', is_override: true, slot_id: 'p10' }];
    const sch = getDailyScheduleWithOverrides(MON, slots, logs);
    expect(sch.entries).toHaveLength(3);
    const swapped = sch.entries.find((e) => e.slotId === 'p10')!;
    expect(swapped).toMatchObject({ subjectId: 'bio', originalSubjectId: 'phys', isSwapped: true, isCancelled: false, source: 'TIMETABLE', startTime: '10:00' });
    expect(sch.entries.some((e) => e.source === 'OVERRIDE')).toBe(false);
    expect(sch.entries.some((e) => e.isCancelled)).toBe(false);
  });

  it('counts for the new subject and leaves the original untouched', () => {
    const logs: AttendanceLog[] = [{ subject_id: 'bio', date: MON, status: 'absent', is_override: true, slot_id: 'p10' }];
    expect(calculateSubjectStats(logs.filter((l) => l.subject_id === 'bio'), 75, 5)).toMatchObject({ totalConducted: 1, attended: 0 });
    expect(calculateSubjectStats(logs.filter((l) => l.subject_id === 'phys'), 75, 5).hasData).toBe(false);
  });

  it('a normal log for the same subject elsewhere is not stolen by the swapped slot', () => {
    const logs: AttendanceLog[] = [
      { subject_id: 'maths', date: MON, status: 'present' },
      { subject_id: 'bio', date: MON, status: 'present', is_override: true, slot_id: 'm9' },
    ];
    const sch = getDailyScheduleWithOverrides(MON, slots, logs);
    // slot m9 is replaced by bio, so the plain Maths log has no slot left and shows up as an extra entry
    expect(sch.entries.find((e) => e.slotId === 'm9')!.subjectId).toBe('bio');
    expect(sch.entries.filter((e) => e.source === 'OVERRIDE')).toHaveLength(1);
  });
});

describe('skipSlotIds', () => {
  it('removes the slot from the day so it can never be unmarked', () => {
    const sch = getDailyScheduleWithOverrides(MON, slots, [], { skipSlotIds: ['p10'] });
    expect(sch.entries.map((e) => e.slotId)).toEqual(['m9', 'c11']);
    expect(sch.entries.every((e) => e.status === 'unmarked')).toBe(true);
  });
  it('skipping every slot of a day does not invent a holiday', () => {
    const sch = getDailyScheduleWithOverrides(MON, slots, [], { skipSlotIds: ['m9', 'p10', 'c11'] });
    expect(sch.entries).toHaveLength(0);
    expect(sch.dayType).toBe('NO_CLASSES');
  });
});

describe('dayOptions', () => {
  it('collects only this date\'s taken slots', () => {
    const events = [ev({ slot_id: 'p10' }), ev({ id: 'e2', date: '2026-11-03', slot_id: 'm9' }), ev({ id: 'e3', slot_id: null })];
    expect(dayOptions(MON, none, events)).toEqual({ skipSlotIds: ['p10'] });
  });
  it('keeps the follow-day override', () => {
    expect(dayOptions(MON, { follows: 5, source: 'date' }, [])).toEqual({ followDayOverrides: { [MON]: 5 } });
  });
  it('is empty when there is nothing to say', () => {
    expect(dayOptions(MON, none, [])).toEqual({});
  });
});

describe('mergeDayRows', () => {
  const schedule = (events: CustomEvent[]) =>
    getDailyScheduleWithOverrides(MON, slots, [], dayOptions(MON, none, events));

  it('puts an event that took a slot at that slot\'s time and names what it replaced', () => {
    const events = [ev({ slot_id: 'p10' })];
    const rows = mergeDayRows(schedule(events), events, slots);
    expect(rows.map((r) => r.key)).toEqual(['slot:m9', 'event:e1', 'slot:c11']);
    expect(rows[1]).toMatchObject({ type: 'event', time: '10:00', replacesSubjectId: 'phys' });
  });

  it('puts untimed extra events last and timed ones in time order', () => {
    const events = [
      ev({ id: 'late', title: 'Sports', kind: 'sports' }),
      ev({ id: 'timed', start_time: '09:30' }),
    ];
    const rows = mergeDayRows(schedule(events), events, slots);
    expect(rows.map((r) => r.key)).toEqual(['slot:m9', 'event:timed', 'slot:p10', 'slot:c11', 'event:late']);
  });

  it('treats an event whose slot is not on this day as a plain extra event', () => {
    const events = [ev({ slot_id: 'gone', start_time: '15:00' })];
    const rows = mergeDayRows(schedule(events), events, slots);
    expect(rows.at(-1)).toMatchObject({ type: 'event', time: '15:00', replacesSubjectId: null });
  });

  it('ignores events of other dates', () => {
    const events = [ev({ date: '2026-11-03' })];
    expect(mergeDayRows(schedule(events), events, slots)).toHaveLength(3);
  });
});

describe('helpers', () => {
  it('normalizes database rows', () => {
    expect(normalizeEvent({ id: 'x', date: '2026-11-02T00:00:00', title: 'Visit', kind: 'visit', status: 'absent', slot_id: null, start_time: '09:00:00', notes: null }))
      .toEqual({ id: 'x', date: '2026-11-02', title: 'Visit', kind: 'visit', status: 'absent', slot_id: null, start_time: '09:00', notes: null });
    expect(normalizeEvent({ id: 'y', date: MON, title: 't', kind: 'weird', status: 'bogus' })).toMatchObject({ kind: 'other', status: 'present' });
  });
  it('filters, summarizes and labels', () => {
    expect(eventsOn([ev(), ev({ id: 'b', date: '2026-11-09' })], MON)).toHaveLength(1);
    expect(summarizeEvents([ev(), ev({ status: 'absent' })])).toEqual({ total: 2, present: 1, absent: 1 });
    expect(kindLabel('visit')).toBe('Industrial visit');
    expect(kindLabel('???')).toBe('Event');
  });
});
