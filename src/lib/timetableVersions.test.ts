import { describe, expect, it } from 'vitest';
import { activeSlots, getDailyScheduleWithOverrides, slotActiveOn, type TimetableSlot } from './attendanceEngine';

// Monday timetable changed on 2026-12-01: Maths at 09:00 became Physics, and a 10:00 class was dropped.
const slots: TimetableSlot[] = [
  { id: 'old9', day_of_week: 1, start_time: '09:00', subject_id: 'maths', effective_from: null, effective_to: '2026-11-30' },
  { id: 'new9', day_of_week: 1, start_time: '09:00', subject_id: 'phys', effective_from: '2026-12-01', effective_to: null },
  { id: 'old10', day_of_week: 1, start_time: '10:00', subject_id: 'chem', effective_from: null, effective_to: '2026-11-30' },
  { id: 'always', day_of_week: 1, start_time: '11:00', subject_id: 'bio' },
];
const subjectsOn = (iso: string) => getDailyScheduleWithOverrides(iso, slots, []).entries.map((e) => e.subjectId);

describe('timetable versions', () => {
  it('days before the change keep the old timetable', () => {
    // 2026-11-23 is a Monday
    expect(subjectsOn('2026-11-23')).toEqual(['maths', 'chem', 'bio']);
  });
  it('days from the change on use the new one', () => {
    expect(subjectsOn('2026-12-07')).toEqual(['phys', 'bio']);
  });
  it('both ends of a range are inclusive', () => {
    expect(slotActiveOn(slots[0], '2026-11-30')).toBe(true);
    expect(slotActiveOn(slots[0], '2026-12-01')).toBe(false);
    expect(slotActiveOn(slots[1], '2026-11-30')).toBe(false);
    expect(slotActiveOn(slots[1], '2026-12-01')).toBe(true);
  });
  it('slots without dates apply on every day (existing data keeps working)', () => {
    expect(slotActiveOn({}, '1999-01-01')).toBe(true);
    expect(slotActiveOn({ effective_from: null, effective_to: null }, '2999-01-01')).toBe(true);
  });
  it('a log for an old-version slot still shows on its own day', () => {
    const logs = [{ subject_id: 'maths', date: '2026-11-23', status: 'absent' as const, slot_id: 'old9' }];
    const sch = getDailyScheduleWithOverrides('2026-11-23', slots, logs);
    expect(sch.entries.find((e) => e.slotId === 'old9')).toMatchObject({ subjectId: 'maths', status: 'absent' });
    expect(sch.entries.some((e) => e.source === 'OVERRIDE')).toBe(false);
  });
  it('activeSlots lists the weekly timetable as of a date', () => {
    expect(activeSlots(slots, '2026-11-01').map((s) => s.id)).toEqual(['old9', 'old10', 'always']);
    expect(activeSlots(slots, '2027-01-04').map((s) => s.id)).toEqual(['new9', 'always']);
  });
});
