import { describe, expect, it } from 'vitest';
import { judgeDay, suggestBunkDays } from './bunkDays';
import type { AttendanceLog, TimetableSlot } from './attendanceEngine';
import type { SnapshotInput } from './notifyRules';

const sub = (id: string, name: string) => ({
  id, name, category: 'theory' as const, min_attendance_pct: 75, fos_buffer_pct: 5, slot_weight: 1,
});
const log = (subject_id: string, date: string, status: 'present' | 'absent'): AttendanceLog => ({ subject_id, date, status });

// A: 10/10 attended (100%). B: 8/10 attended (80%). Both have a 75% minimum and a 5-point buffer.
const logs: AttendanceLog[] = [
  ...Array.from({ length: 10 }, (_, i) => log('A', `2026-10-${String(i + 1).padStart(2, '0')}`, 'present')),
  ...Array.from({ length: 8 }, (_, i) => log('B', `2026-10-${String(i + 1).padStart(2, '0')}`, 'present')),
  log('B', '2026-10-09', 'absent'), log('B', '2026-10-10', 'absent'),
];
// Mon: A only. Tue: B only. Wed: A and B.
const slots: TimetableSlot[] = [
  { id: 'm', day_of_week: 1, start_time: '09:00', subject_id: 'A' },
  { id: 't', day_of_week: 2, start_time: '09:00', subject_id: 'B' },
  { id: 'w1', day_of_week: 3, start_time: '09:00', subject_id: 'A' },
  { id: 'w2', day_of_week: 3, start_time: '10:00', subject_id: 'B' },
];
const input: SnapshotInput = {
  subjects: [sub('A', 'Algebra'), sub('B', 'Biology')], slots, logs, weekdayRules: [], dateOverrides: [],
};
const MON = '2026-11-02'; // a Monday

describe('judgeDay', () => {
  it('a safe day lists what it costs', () => {
    const d = judgeDay(input, MON)!;
    expect(d).toMatchObject({ date: MON, weekday: 'Monday', classes: 1, verdict: 'safe' });
    expect(d.subjects).toHaveLength(1);
    expect(d.subjects[0]).toMatchObject({ name: 'Algebra', classes: 1 });
    expect(d.cost).toBeCloseTo(9.1, 1); // 100% -> 90.9%
  });
  it('a day that would push a subject under its minimum is flagged', () => {
    const d = judgeDay(input, '2026-11-03')!; // Tuesday: Biology 8/10 -> 8/11 = 72.7%
    expect(d.verdict).toBe('danger');
    expect(d.limiting).toBe('Biology');
  });
  it('days with no classes are not suggestions at all', () => {
    expect(judgeDay(input, '2026-11-07')).toBeNull(); // Saturday
  });
  it('a holiday removes the day', () => {
    const hol = { ...input, holidays: [{ id: 'h', start_date: MON, end_date: MON, label: 'x' }] };
    expect(judgeDay(hol, MON)).toBeNull();
  });
});

describe('suggestBunkDays', () => {
  const advice = suggestBunkDays(input, MON, 21);
  it('splits days into best / must attend', () => {
    expect(advice.best.every((d) => d.verdict === 'safe')).toBe(true);
    expect(advice.best.map((d) => d.weekday)).toEqual(['Monday', 'Monday', 'Monday']);
    expect(advice.mustAttend.map((d) => d.weekday).sort()).toEqual(['Tuesday', 'Tuesday', 'Tuesday', 'Wednesday', 'Wednesday', 'Wednesday']);
  });
  it('ranks cheapest first', () => {
    const costs = advice.best.map((d) => d.cost);
    expect([...costs].sort((a, b) => a - b)).toEqual(costs);
  });
  it('"together" stops before the stretch stops being safe', () => {
    // 10/11 = 90.9, 10/12 = 83.3 (above the 80 target), 10/13 = 76.9 (inside the buffer)
    expect(advice.together.dates).toEqual(['2026-11-02', '2026-11-09']);
    expect(advice.together.classes).toBe(2);
  });
  it('is empty-handed when nothing can be skipped safely', () => {
    const tight = { ...input, logs: logs.filter((l) => l.subject_id !== 'A') }; // A has no data -> ignored; B is the only guard
    const a = suggestBunkDays({ ...tight, slots: slots.filter((s) => s.subject_id === 'B') }, MON, 14);
    expect(a.best).toEqual([]);
    expect(a.together.dates).toEqual([]);
  });
});
