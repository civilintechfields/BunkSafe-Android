import { describe, expect, it } from 'vitest';
import { getDailyScheduleWithOverrides, type TimetableSlot } from './attendanceEngine';
import { isSwapped, resolveFollow, weekdayOfISO, type DateOverride, type WeekdayRule } from './dayRules';

const SAT = '2026-11-28'; // a Saturday
const MON = '2026-11-30';
const rule = (day_of_week: number, follows_dow: number): WeekdayRule => ({ id: `r${day_of_week}`, day_of_week, follows_dow });
const over = (on_date: string, follows_dow: number): DateOverride => ({ id: `o${on_date}`, on_date, follows_dow });

describe('resolveFollow', () => {
  it('finds the weekday of an ISO date without timezone drift', () => {
    expect(weekdayOfISO(SAT)).toBe(6);
    expect(weekdayOfISO(MON)).toBe(1);
  });
  it('returns nothing when no rule applies', () => {
    expect(resolveFollow(SAT, [], [])).toEqual({ follows: null, source: null });
  });
  it('applies a recurring weekday rule to every matching date', () => {
    const r = [rule(6, 1)];
    expect(resolveFollow(SAT, r, [])).toEqual({ follows: 1, source: 'rule' });
    expect(resolveFollow('2026-12-05', r, [])).toEqual({ follows: 1, source: 'rule' });
    expect(resolveFollow(MON, r, [])).toEqual({ follows: null, source: null });
  });
  it('lets a one-off date override beat the weekly rule', () => {
    expect(resolveFollow(SAT, [rule(6, 1)], [over(SAT, 5)])).toEqual({ follows: 5, source: 'date' });
  });
  it('treats "own weekday" as an exception to a weekly rule', () => {
    const f = resolveFollow(SAT, [rule(6, 1)], [over(SAT, 6)]);
    expect(f).toEqual({ follows: 6, source: 'date' });
    expect(isSwapped(SAT, f)).toBe(false);
  });
  it('reports whether a date really runs another day', () => {
    expect(isSwapped(SAT, { follows: 1, source: 'rule' })).toBe(true);
    expect(isSwapped(SAT, { follows: null, source: null })).toBe(false);
  });
});

describe('engine integration: Saturday follows Monday', () => {
  const slot = (id: string, day: number, time: string, subject: string): TimetableSlot =>
    ({ id, day_of_week: day, start_time: time, subject_id: subject });
  const slots = [slot('m1', 1, '09:00', 'maths'), slot('m2', 1, '10:00', 'physics'), slot('f1', 5, '09:00', 'art')];

  it('runs the followed day\'s classes and flags it as a working day', () => {
    const f = resolveFollow(SAT, [rule(6, 1)], []);
    const day = getDailyScheduleWithOverrides(SAT, slots, [], { followDayOverrides: { [SAT]: f.follows! } });
    expect(day.entries.map((e) => e.subjectId)).toEqual(['maths', 'physics']);
    expect(day.dayType).toBe('EXTRA_WORKING_DAY');
  });
  it('has no classes without the rule', () => {
    expect(getDailyScheduleWithOverrides(SAT, slots, []).dayType).toBe('NO_CLASSES');
  });
  it('a one-off swap on a weekday uses the other timetable', () => {
    const day = getDailyScheduleWithOverrides(MON, slots, [], { followDayOverrides: { [MON]: 5 } });
    expect(day.entries.map((e) => e.subjectId)).toEqual(['art']);
  });
});
