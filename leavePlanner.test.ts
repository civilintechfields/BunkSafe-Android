import { describe, expect, it } from 'vitest';
import { expandRange, longestSafeLeave, planLeave } from './leavePlanner';
import type { SnapshotInput } from './notifyRules';
import type { AttendanceLog } from './attendanceEngine';

// 2026-12-07 is a Monday. One subject, one class every Monday and Tuesday.
const logs = (present: number, absent: number): AttendanceLog[] => [
  ...Array.from({ length: present }, (_, i) => ({ subject_id: 's', date: `2026-10-${String(i + 1).padStart(2, '0')}`, status: 'present' as const })),
  ...Array.from({ length: absent }, (_, i) => ({ subject_id: 's', date: `2026-09-${String(i + 1).padStart(2, '0')}`, status: 'absent' as const })),
];
const mk = (l: AttendanceLog[]): SnapshotInput => ({
  subjects: [{ id: 's', name: 'Maths', category: 'theory', min_attendance_pct: 75, fos_buffer_pct: 5, slot_weight: 1 }],
  slots: [{ id: 'a', day_of_week: 1, start_time: '09:00', subject_id: 's' }, { id: 'b', day_of_week: 2, start_time: '09:00', subject_id: 's' }],
  logs: l, weekdayRules: [], dateOverrides: [],
});

describe('expandRange', () => {
  it('is inclusive and empty when reversed', () => {
    expect(expandRange('2026-12-07', '2026-12-09')).toEqual(['2026-12-07', '2026-12-08', '2026-12-09']);
    expect(expandRange('2026-12-09', '2026-12-07')).toEqual([]);
  });
});

describe('planLeave', () => {
  it('uses the real stats engine: 18/20 -> 18/22 after two missed classes', () => {
    const p = planLeave(mk(logs(18, 2)), ['2026-12-07', '2026-12-08'], 'absent');
    expect(p.classes).toBe(2);
    expect(p.rows[0].missed).toBe(2);
    expect(p.rows[0].before.currentPercentage).toBe(90);
    expect(p.rows[0].after.currentPercentage).toBeCloseTo(81.818, 2);
    expect(p.verdict).toBe('safe');
  });
  it('flags danger when a subject would drop under its minimum', () => {
    const p = planLeave(mk(logs(15, 5)), ['2026-12-07', '2026-12-08'], 'absent'); // 75% -> 68%
    expect(p.verdict).toBe('danger');
    expect(p.rows[0].after.classesNeededForMin).toBeGreaterThan(0);
  });
  it('flags caution inside the safety buffer', () => {
    const p = planLeave(mk(logs(17, 3)), ['2026-12-07'], 'absent'); // 85% -> 80.95%: >= 80 target? 17/21=80.95 -> SAFE; use 16/4
    expect(['safe', 'caution']).toContain(p.verdict);
    expect(planLeave(mk(logs(16, 4)), ['2026-12-07'], 'absent').verdict).toBe('caution'); // 80% -> 76.2%
  });
  it('OD that gets approved counts as attended', () => {
    const p = planLeave(mk(logs(15, 5)), ['2026-12-07', '2026-12-08'], 'od');
    expect(p.rows[0].after.currentPercentage).toBeGreaterThan(75);
  });
  it('ignores days without classes and already-marked classes', () => {
    expect(planLeave(mk(logs(18, 2)), ['2026-12-05', '2026-12-06'], 'absent').verdict).toBe('none');
    const marked = [...logs(18, 2), { subject_id: 's', date: '2026-12-07', status: 'present' as const }];
    expect(planLeave(mk(marked), ['2026-12-07'], 'absent').classes).toBe(0);
  });
});

describe('longestSafeLeave', () => {
  it('stops before the day that would break the minimum', () => {
    const r = longestSafeLeave(mk(logs(18, 2)), '2026-12-07', 'absent', false); // 90%: can miss floor((1800-75*20)/75)=4
    expect(r.classes).toBe(4);
    expect(r.firstBreak).toBe('2026-12-21');   // Mon 7, Tue 8, Mon 14, Tue 15 are fine; Mon 21 is the 5th class
    expect(r.lastSafe).toBe('2026-12-20');
    expect(r.breaker).toBe('Maths');
  });
  it('is stricter when the safety buffer must be kept', () => {
    const loose = longestSafeLeave(mk(logs(18, 2)), '2026-12-07', 'absent', false);
    const strict = longestSafeLeave(mk(logs(18, 2)), '2026-12-07', 'absent', true);
    expect(strict.classes).toBeLessThan(loose.classes);
  });
  it('reports no limit when nothing is at risk within the window', () => {
    const r = longestSafeLeave({ ...mk(logs(18, 2)), slots: [] }, '2026-12-07', 'absent', true, 10);
    expect(r.firstBreak).toBeNull();
    expect(r.days).toBe(10);
  });
});
