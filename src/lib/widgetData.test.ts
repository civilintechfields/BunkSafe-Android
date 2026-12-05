import { describe, expect, it } from 'vitest';
import { buildWidgetPayload } from './widgetData';
import type { AttendanceLog, TimetableSlot } from './attendanceEngine';
import type { SnapshotInput } from './notifyRules';

const sub = (id: string, name: string) => ({
  id, name, category: 'theory' as const, min_attendance_pct: 75, fos_buffer_pct: 5, slot_weight: 1,
});
// Monday 9 Nov 2026
const NOW = new Date(2026, 10, 9, 8, 0);
const slots: TimetableSlot[] = [
  { id: 'b', day_of_week: 1, start_time: '10:00', subject_id: 'phys' },
  { id: 'a', day_of_week: 1, start_time: '09:00', subject_id: 'maths' },
];
const base: SnapshotInput = {
  subjects: [sub('maths', 'Maths'), sub('phys', 'Physics')], slots, logs: [], weekdayRules: [], dateOverrides: [],
};

describe('widget payload', () => {
  it('lists today\'s slots in time order with names', () => {
    const p = buildWidgetPayload(base, NOW);
    expect(p.date).toBe('2026-11-09');
    expect(p.classes.map((c) => [c.time, c.name, c.status])).toEqual([['09:00', 'Maths', 'unmarked'], ['10:00', 'Physics', 'unmarked']]);
    expect(p.overall).toBeNull();
    expect(p.note).toBeNull();
    expect(p.label).toMatch(/9/);
  });

  it('carries today\'s status and the overall percentage', () => {
    const logs: AttendanceLog[] = [
      { subject_id: 'maths', date: '2026-11-02', status: 'present' },
      { subject_id: 'maths', date: '2026-11-09', status: 'absent' },
    ];
    const p = buildWidgetPayload({ ...base, logs }, NOW);
    expect(p.classes[0]).toMatchObject({ subjectId: 'maths', status: 'absent', slotId: 'a' });
    expect(p.overall).toBe(50);
  });

  it('shows a replaced class as the substitute, in its slot', () => {
    const logs: AttendanceLog[] = [{ subject_id: 'bio', date: '2026-11-09', status: 'present', slot_id: 'b', is_override: true }];
    const p = buildWidgetPayload({ ...base, subjects: [...base.subjects, sub('bio', 'Biology')], logs }, NOW);
    expect(p.classes.map((c) => c.name)).toEqual(['Maths', 'Biology']);
  });

  it('leaves out extra classes (nothing to tap) and slots an event took', () => {
    const logs: AttendanceLog[] = [{ subject_id: 'phys', date: '2026-11-09', status: 'present', is_override: true }];
    const events = [{ id: 'e', date: '2026-11-09', title: 'Seminar', kind: 'seminar' as const, status: 'present' as const, slot_ids: ['a'], counts_as_od: false, start_time: null, notes: null }];
    const p = buildWidgetPayload({ ...base, logs, events }, NOW);
    // slot a is the seminar's; slot b matched the Physics log
    expect(p.classes.map((c) => c.slotId)).toEqual(['b']);
  });

  it('a holiday has nothing to mark and names itself', () => {
    const holidays = [{ id: 'h', start_date: '2026-11-09', end_date: '2026-11-13', label: 'Exam week' }];
    const p = buildWidgetPayload({ ...base, holidays }, NOW);
    expect(p.classes).toEqual([]);
    expect(p.note).toBe('Exam week');
  });

  it('a day with no timetable has no classes', () => {
    expect(buildWidgetPayload(base, new Date(2026, 10, 8)).classes).toEqual([]); // Sunday
  });
});
