/**
 * attendanceEngine.test.ts
 * Works unchanged in Vitest and Jest (describe / it / expect are globals in
 * Jest; for Vitest add `import { describe, it, expect } from 'vitest'`).
 */
import { describe, it, expect } from 'vitest';
import {
  calculateSubjectStats,
  calculateOverallStats,
  getDailyScheduleWithOverrides,
  type AttendanceLog,
  type AttendanceStatus,
  type TimetableSlot,
} from './attendanceEngine';

/** Build N logs of one status: logsOf('present', 18) */
const logsOf = (status: AttendanceStatus, n: number) =>
  Array.from({ length: n }, () => ({ status }));

describe('calculateSubjectStats', () => {
  it('0 classes conducted: 100%, SAFE, no division by zero', () => {
    const s = calculateSubjectStats([], 75, 5);
    expect(s.hasData).toBe(false);
    expect(s.totalConducted).toBe(0);
    expect(s.currentPercentage).toBe(100);
    expect(s.status).toBe('SAFE');
    expect(s.safeSkipsRemaining).toBe(0);
    expect(s.hardSkipsRemaining).toBe(0);
    expect(s.classesNeededForFoS).toBe(0);
    expect(s.classesNeededForMin).toBe(0);
  });

  it('only cancelled logs behave exactly like zero classes', () => {
    const s = calculateSubjectStats(logsOf('cancelled', 6), 75, 5);
    expect(s.totalConducted).toBe(0);
    expect(s.hasData).toBe(false);
  });

  it('cancelled classes never change the percentage', () => {
    const logs = [...logsOf('present', 3), ...logsOf('absent', 1), ...logsOf('cancelled', 5)];
    const s = calculateSubjectStats(logs, 75, 5);
    expect(s.totalConducted).toBe(4);
    expect(s.currentPercentage).toBe(75);
  });

  it('SAFE: 18/20 -> 90%, target 80, 2 safe skips, 4 hard skips', () => {
    const s = calculateSubjectStats([...logsOf('present', 18), ...logsOf('absent', 2)], 75, 5);
    expect(s.currentPercentage).toBe(90);
    expect(s.targetWithFoS).toBe(80);
    expect(s.safeSkipsRemaining).toBe(2); // 18/22 = 81.8%, 18/23 = 78.3%
    expect(s.hardSkipsRemaining).toBe(4); // 18/24 = 75% exactly
    expect(s.classesNeededForFoS).toBe(0);
    expect(s.status).toBe('SAFE');
  });

  it('exactly on the FoS line counts as SAFE with 0 safe skips', () => {
    const s = calculateSubjectStats([...logsOf('present', 16), ...logsOf('absent', 4)], 75, 5);
    expect(s.currentPercentage).toBe(80);
    expect(s.status).toBe('SAFE');
    expect(s.safeSkipsRemaining).toBe(0);
    expect(s.hardSkipsRemaining).toBe(1); // 16/21 = 76.2% ok, 16/22 = 72.7% no
  });

  it('WARNING_FOS: 15/20 = 75% -> must attend 5 in a row to reach 80%', () => {
    const s = calculateSubjectStats([...logsOf('present', 15), ...logsOf('absent', 5)], 75, 5);
    expect(s.status).toBe('WARNING_FOS');
    expect(s.hardSkipsRemaining).toBe(0);
    expect(s.safeSkipsRemaining).toBe(0);
    expect(s.classesNeededForMin).toBe(0);
    expect(s.classesNeededForFoS).toBe(5); // 20/25 = 80%
  });

  it('CRITICAL: 7/10 = 70% -> need 2 for minimum, 5 for FoS', () => {
    const s = calculateSubjectStats([...logsOf('present', 7), ...logsOf('absent', 3)], 75, 5);
    expect(s.status).toBe('CRITICAL');
    expect(s.hardSkipsRemaining).toBe(0);
    expect(s.classesNeededForMin).toBe(2); // 9/12 = 75%
    expect(s.classesNeededForFoS).toBe(5); // 12/15 = 80%
  });

  it('includeOD flag: od_pending is conducted, attended only when true', () => {
    const logs = [...logsOf('present', 8), ...logsOf('od_pending', 2)];
    expect(calculateSubjectStats(logs, 75, 5).currentPercentage).toBe(80);
    expect(calculateSubjectStats(logs, 75, 5, { includeOD: true }).currentPercentage).toBe(100);
  });

  it('slotWeight: a 2-credit lab slot is worth 2 classes', () => {
    // 3 present + 1 absent slots, weight 2 => 6/8 = 75%
    const logs = [...logsOf('present', 3), ...logsOf('absent', 1)];
    const s = calculateSubjectStats(logs, 75, 5, { slotWeight: 2 });
    expect(s.attended).toBe(6);
    expect(s.totalConducted).toBe(8);
    expect(s.currentPercentage).toBe(75);
    expect(s.classesNeededForFoS).toBe(1); // one lab slot -> 8/10 = 80%
  });

  it('invalid slotWeight falls back to 1', () => {
    const s = calculateSubjectStats(logsOf('present', 2), 75, 5, { slotWeight: -3 });
    expect(s.totalConducted).toBe(2);
  });

  it('FoS target is capped at 100 (min 98 + FoS 5)', () => {
    expect(calculateSubjectStats([], 98, 5).targetWithFoS).toBe(100);
  });

  it('100% target already broken is unreachable -> Infinity', () => {
    const s = calculateSubjectStats([...logsOf('present', 9), ...logsOf('absent', 1)], 100, 0);
    expect(s.classesNeededForMin).toBe(Infinity);
    expect(s.status).toBe('CRITICAL');
  });

  it('0% threshold means unlimited skips', () => {
    const s = calculateSubjectStats(logsOf('present', 1), 0, 0);
    expect(s.hardSkipsRemaining).toBe(Infinity);
  });

  it('avoids float traps (80% of 5 classes is exactly 4)', () => {
    const s = calculateSubjectStats([...logsOf('present', 4), ...logsOf('absent', 1)], 75, 5);
    expect(s.status).toBe('SAFE');
  });
});

describe('calculateOverallStats', () => {
  const theory = (id: string) => ({
    id,
    category: 'theory' as const,
    min_attendance_pct: 75,
    fos_buffer_pct: 5,
  });
  const practical = (id: string) => ({
    id,
    category: 'practical' as const,
    min_attendance_pct: 75,
    fos_buffer_pct: 5,
  });

  it('separates theory / practical / overall', () => {
    const r = calculateOverallStats([
      { subject: theory('t1'), logs: [...logsOf('present', 9), ...logsOf('absent', 1)] }, // 90%
      { subject: theory('t2'), logs: [...logsOf('present', 5), ...logsOf('absent', 5)] }, // 50%
      { subject: practical('p1'), logs: logsOf('present', 10) }, // 100%
    ]);
    expect(r.theory.meanPercentage).toBe(70);
    expect(r.theory.pooledPercentage).toBe(70); // 14/20
    expect(r.practical.pooledPercentage).toBe(100);
    expect(r.overall.pooledPercentage).toBeCloseTo((24 / 30) * 100); // 80
    expect(r.overall.meanPercentage).toBeCloseTo((90 + 50 + 100) / 3);
    expect(r.perSubject).toHaveLength(3);
  });

  it('pooled and mean differ when class counts differ', () => {
    const r = calculateOverallStats([
      { subject: theory('a'), logs: logsOf('present', 1) }, // 100% of 1
      { subject: theory('b'), logs: [...logsOf('present', 1), ...logsOf('absent', 9)] }, // 10% of 10
    ]);
    expect(r.theory.meanPercentage).toBeCloseTo(55);
    expect(r.theory.pooledPercentage).toBeCloseTo((2 / 11) * 100);
  });

  it('empty group / no data returns null, not NaN', () => {
    const r = calculateOverallStats([{ subject: theory('t'), logs: [] }]);
    expect(r.theory.pooledPercentage).toBeNull();
    expect(r.theory.meanPercentage).toBeNull();
    expect(r.practical.subjectCount).toBe(0);
    expect(r.practical.pooledPercentage).toBeNull();
    expect(r.overall.meanPercentage).toBeNull();
  });

  it('subjects without data do not drag the mean down', () => {
    const r = calculateOverallStats([
      { subject: theory('a'), logs: logsOf('present', 4) },
      { subject: theory('b'), logs: [] },
    ]);
    expect(r.theory.meanPercentage).toBe(100);
    expect(r.theory.subjectsWithData).toBe(1);
  });

  it('honors slot_weight and includeOD', () => {
    const lab = { ...practical('lab'), slot_weight: 2 };
    const r = calculateOverallStats(
      [{ subject: lab, logs: [...logsOf('present', 1), ...logsOf('od_pending', 1)] }],
      true,
    );
    expect(r.practical.attended).toBe(4);
    expect(r.practical.conducted).toBe(4);
  });
});

describe('getDailyScheduleWithOverrides', () => {
  // 2026-11-27 Fri(5), 2026-11-28 Sat(6), 2026-11-29 Sun(0), 2026-11-30 Mon(1)
  const slots: TimetableSlot[] = [
    { id: 's-mon-2', day_of_week: 1, start_time: '10:00:00', subject_id: 'phy' },
    { id: 's-mon-1', day_of_week: 1, start_time: '09:00:00', subject_id: 'math' },
    { id: 's-fri-1', day_of_week: 5, start_time: '09:00', subject_id: 'chem' },
  ];
  const log = (over: Partial<AttendanceLog>): AttendanceLog => ({
    subject_id: 'math',
    date: '2026-11-30',
    status: 'present',
    ...over,
  });

  it('regular day: slots sorted by time, unmarked when no log', () => {
    const d = getDailyScheduleWithOverrides('2026-11-30', slots, []);
    expect(d.dayType).toBe('REGULAR');
    expect(d.dayOfWeek).toBe(1);
    expect(d.entries.map((e) => e.subjectId)).toEqual(['math', 'phy']);
    expect(d.entries.every((e) => e.status === 'unmarked' && !e.countsTowardStats)).toBe(true);
    expect(d.entries[0].startTime).toBe('09:00');
  });

  it('attaches logs to the right slot and ignores logs from other dates', () => {
    const d = getDailyScheduleWithOverrides('2026-11-30', slots, [
      log({ subject_id: 'phy', status: 'absent' }),
      log({ subject_id: 'math', date: '2026-11-23' }), // other date
    ]);
    expect(d.entries[0].status).toBe('unmarked');
    expect(d.entries[1].status).toBe('absent');
    expect(d.entries[1].countsTowardStats).toBe(true);
    expect(d.entries).toHaveLength(2);
  });

  it('cancelled lecture: flagged, excluded from stats, day stays REGULAR', () => {
    const d = getDailyScheduleWithOverrides('2026-11-30', slots, [
      log({ subject_id: 'math', status: 'cancelled' }),
    ]);
    expect(d.entries[0].isCancelled).toBe(true);
    expect(d.entries[0].countsTowardStats).toBe(false);
    expect(d.dayType).toBe('REGULAR');
  });

  it('holiday via cancelled logs on every slot', () => {
    const d = getDailyScheduleWithOverrides('2026-11-30', slots, [
      log({ subject_id: 'math', status: 'cancelled' }),
      log({ subject_id: 'phy', status: 'cancelled' }),
    ]);
    expect(d.dayType).toBe('HOLIDAY');
  });

  it('declared holiday: unmarked slots become cancelled; explicit log still wins', () => {
    const opts = { holidays: ['2026-11-30'] };
    const all = getDailyScheduleWithOverrides('2026-11-30', slots, [], opts);
    expect(all.dayType).toBe('HOLIDAY');
    expect(all.entries.every((e) => e.isCancelled)).toBe(true);

    const held = getDailyScheduleWithOverrides(
      '2026-11-30',
      slots,
      [log({ subject_id: 'math', status: 'present' })],
      opts,
    );
    expect(held.entries[0].isCancelled).toBe(false);
    expect(held.dayType).toBe('REGULAR');
  });

  it('Saturday working day (no timetable): override logs appear as OVERRIDE entries', () => {
    const d = getDailyScheduleWithOverrides('2026-11-28', slots, [
      log({ date: '2026-11-28', subject_id: 'math', is_override: true }),
      log({ date: '2026-11-28', subject_id: 'phy', is_override: true, status: 'absent' }),
    ]);
    expect(d.dayType).toBe('EXTRA_WORKING_DAY');
    expect(d.entries.every((e) => e.source === 'OVERRIDE')).toBe(true);
    expect(d.entries).toHaveLength(2);
  });

  it('Saturday following the Monday timetable', () => {
    const d = getDailyScheduleWithOverrides('2026-11-28', slots, [], {
      followDayOverrides: { '2026-11-28': 1 },
    });
    expect(d.dayType).toBe('EXTRA_WORKING_DAY');
    expect(d.dayOfWeek).toBe(1);
    expect(d.entries.map((e) => e.subjectId)).toEqual(['math', 'phy']);
  });

  it('weekend with nothing scheduled -> NO_CLASSES', () => {
    const d = getDailyScheduleWithOverrides('2026-11-29', slots, []);
    expect(d.dayType).toBe('NO_CLASSES');
    expect(d.entries).toEqual([]);
  });

  it('swap WITH slot_id: slot shows the substitute and remembers the original', () => {
    const d = getDailyScheduleWithOverrides('2026-11-30', slots, [
      log({ subject_id: 'bio', slot_id: 's-mon-1', is_override: true }),
    ]);
    expect(d.entries[0].subjectId).toBe('bio');
    expect(d.entries[0].originalSubjectId).toBe('math');
    expect(d.entries[0].isSwapped).toBe(true);
    expect(d.entries).toHaveLength(2);
  });

  it('swap WITHOUT slot_id: cancel original + override substitute appended', () => {
    const d = getDailyScheduleWithOverrides('2026-11-30', slots, [
      log({ subject_id: 'math', status: 'cancelled' }),
      log({ subject_id: 'bio', is_override: true }),
    ]);
    expect(d.entries).toHaveLength(3);
    expect(d.entries[0].isCancelled).toBe(true);
    expect(d.entries[2]).toMatchObject({ source: 'OVERRIDE', subjectId: 'bio', startTime: null });
  });

  it('extra class of an already-scheduled subject becomes a separate entry', () => {
    const d = getDailyScheduleWithOverrides('2026-11-30', slots, [
      log({ subject_id: 'math' }),
      log({ subject_id: 'math', is_override: true }), // compensatory lecture
    ]);
    expect(d.entries).toHaveLength(3);
    expect(d.entries.filter((e) => e.source === 'OVERRIDE')).toHaveLength(1);
  });

  it('accepts a Date object (local calendar day) and does not mutate inputs', () => {
    const frozen = JSON.stringify(slots);
    const d = getDailyScheduleWithOverrides(new Date(2026, 10, 30, 23, 59), slots, []);
    expect(d.date).toBe('2026-11-30');
    expect(JSON.stringify(slots)).toBe(frozen);
  });

  it('throws a clear error for invalid dates', () => {
    expect(() => getDailyScheduleWithOverrides('30/11/2026', slots, [])).toThrow(RangeError);
  });
});

describe('calculateOverallStats: exclude_from_total', () => {
  const mk = (id: string, category: 'theory' | 'practical', exclude: boolean, att: number, abs: number) => ({
    subject: { id, name: id, category, min_attendance_pct: 75, fos_buffer_pct: 5, slot_weight: 1, exclude_from_total: exclude },
    logs: [
      ...Array.from({ length: att }, () => ({ status: 'present' as const })),
      ...Array.from({ length: abs }, () => ({ status: 'absent' as const })),
    ],
  });
  it('leaves excluded subjects out of every total but keeps their own stats', () => {
    const r = calculateOverallStats([mk('maths', 'theory', false, 9, 1), mk('mentoring', 'theory', true, 0, 10)]);
    expect(r.overall.pooledPercentage).toBe(90);
    expect(r.theory.pooledPercentage).toBe(90);
    expect(r.overall.subjectCount).toBe(1);
    expect(r.perSubject).toHaveLength(2);
    expect(r.perSubject.find((x) => x.subject.id === 'mentoring')?.stats.currentPercentage).toBe(0);
  });
  it('includes everything when the flag is off or missing', () => {
    const r = calculateOverallStats([mk('a', 'theory', false, 5, 5), mk('b', 'practical', false, 10, 0)]);
    expect(r.overall.pooledPercentage).toBeCloseTo(75);
    expect(r.practical.pooledPercentage).toBe(100);
  });
  it('shows no total when every subject is excluded', () => {
    const r = calculateOverallStats([mk('only', 'theory', true, 3, 1)]);
    expect(r.overall.pooledPercentage).toBeNull();
    expect(r.overall.subjectCount).toBe(0);
  });
});

describe('calculateSubjectStats: corrections to match the university', () => {
  const logs = [...Array.from({ length: 6 }, () => ({ status: 'present' as const })), ...Array.from({ length: 2 }, () => ({ status: 'absent' as const }))];
  it('adds a left-out attended class', () => {
    const s = calculateSubjectStats(logs, 75, 5, { adjustConducted: 1, adjustAttended: 1 });
    expect(s.totalConducted).toBe(9);
    expect(s.attended).toBe(7);
  });
  it('adds an extra missed class and can remove one', () => {
    expect(calculateSubjectStats(logs, 75, 5, { adjustConducted: 2 }).totalConducted).toBe(10);
    const r = calculateSubjectStats(logs, 75, 5, { adjustConducted: -1 });
    expect(r.totalConducted).toBe(7);
  });
  it('never goes negative or lets attended exceed conducted', () => {
    expect(calculateSubjectStats(logs, 75, 5, { adjustConducted: -50, adjustAttended: -50 }).totalConducted).toBe(0);
    const s = calculateSubjectStats(logs, 75, 5, { adjustAttended: 50 });
    expect(s.attended).toBe(s.totalConducted);
  });
  it('flows into the overall total through the subject fields', () => {
    const r = calculateOverallStats([{ subject: { category: 'theory', min_attendance_pct: 75, fos_buffer_pct: 5, adj_conducted: 2, adj_attended: 2 }, logs }]);
    expect(r.overall.conducted).toBe(10);
    expect(r.overall.attended).toBe(8);
  });
});
