import { describe, expect, it } from 'vitest';
import {
  holidayDays, holidayOn, holidayRange, normalizeHoliday, validateHoliday, MAX_HOLIDAY_DAYS, type Holiday,
} from './holidays';
import { dayOptions } from './customEvents';
import { getDailyScheduleWithOverrides, type AttendanceLog, type TimetableSlot } from './attendanceEngine';

const h = (o: Partial<Holiday> = {}): Holiday => ({ id: 'h1', start_date: '2026-11-09', end_date: '2026-11-13', label: 'Exam week', ...o });
const none = { follows: null, source: null } as const;
// 2026-11-09 is a Monday
const slots: TimetableSlot[] = [
  { id: 'a', day_of_week: 1, start_time: '09:00', subject_id: 'maths' },
  { id: 'b', day_of_week: 1, start_time: '10:00', subject_id: 'phys' },
];

describe('holiday ranges', () => {
  it('covers both end dates and nothing outside', () => {
    const hs = [h()];
    expect(holidayOn(hs, '2026-11-08')).toBeUndefined();
    expect(holidayOn(hs, '2026-11-09')?.label).toBe('Exam week');
    expect(holidayOn(hs, '2026-11-13')?.label).toBe('Exam week');
    expect(holidayOn(hs, '2026-11-14')).toBeUndefined();
  });
  it('counts days inclusively, across month ends', () => {
    expect(holidayDays(h())).toBe(5);
    expect(holidayDays(h({ start_date: '2026-11-09', end_date: '2026-11-09' }))).toBe(1);
    expect(holidayDays(h({ start_date: '2026-10-30', end_date: '2026-11-02' }))).toBe(4);
  });
  it('validates ranges', () => {
    expect(validateHoliday({ start_date: '2026-11-09', end_date: '2026-11-13', label: '' })).toBeNull();
    expect(validateHoliday({ start_date: '2026-11-13', end_date: '2026-11-09', label: '' })).toMatch(/before/);
    expect(validateHoliday({ start_date: '', end_date: '2026-11-09', label: '' })).toMatch(/both/);
    expect(validateHoliday({ start_date: '2026-01-01', end_date: '2030-01-01', label: '' })).toContain(String(MAX_HOLIDAY_DAYS));
  });
  it('normalizes database rows and fixes a backwards range', () => {
    expect(normalizeHoliday({ id: 'x', start_date: '2026-11-09T00:00:00', end_date: '2026-11-05', label: null }))
      .toEqual({ id: 'x', start_date: '2026-11-09', end_date: '2026-11-09', label: '' });
  });
  it('formats ranges for lists', () => {
    expect(holidayRange(h({ start_date: '2026-11-09', end_date: '2026-11-09' }))).toMatch(/9/);
    expect(holidayRange(h())).toMatch(/9.*to.*13/);
  });
});

describe('a holiday inside the schedule', () => {
  const opts = (hs: Holiday[]) => dayOptions('2026-11-10', none, [], hs);
  it('asks the engine for a declared holiday only inside the range', () => {
    expect(dayOptions('2026-11-10', none, [], [h()])).toEqual({ holidays: ['2026-11-10'] });
    expect(dayOptions('2026-11-16', none, [], [h()])).toEqual({});
  });
  it('unmarked classes are skipped (cancelled), and the day is a holiday', () => {
    // 2026-11-09 Monday
    const sch = getDailyScheduleWithOverrides('2026-11-09', slots, [], dayOptions('2026-11-09', none, [], [h()]));
    expect(sch.entries.every((e) => e.isCancelled && e.status === 'unmarked')).toBe(true);
    expect(sch.dayType).toBe('HOLIDAY');
    expect(opts([h()])).toEqual({ holidays: ['2026-11-10'] });
  });
  it('something you marked on a holiday stays exactly as marked and still counts', () => {
    const logs: AttendanceLog[] = [{ subject_id: 'maths', date: '2026-11-09', status: 'present' }];
    const sch = getDailyScheduleWithOverrides('2026-11-09', slots, logs, dayOptions('2026-11-09', none, [], [h()]));
    const maths = sch.entries.find((e) => e.subjectId === 'maths')!;
    expect(maths).toMatchObject({ status: 'present', isCancelled: false, countsTowardStats: true });
    expect(sch.entries.find((e) => e.subjectId === 'phys')).toMatchObject({ status: 'unmarked', isCancelled: true });
    expect(sch.dayType).toBe('REGULAR');
  });
});
