import { describe, expect, it } from 'vitest';
import { buildBackup, chunk, parseBackup, remapBackup, uuid } from './backup';

const src = {
  semester: { name: 'Sem 5' },
  subjects: [
    { id: 's1', name: 'Maths', category: 'theory' as const, min_attendance_pct: 75, fos_buffer_pct: 5, slot_weight: 1 },
    { id: 's2', name: 'Physics Lab', category: 'practical' as const, min_attendance_pct: 80, fos_buffer_pct: 5, slot_weight: 2 },
  ],
  slots: [{ id: 'a', day_of_week: 1, start_time: '09:00:00', subject_id: 's1' }, { id: 'b', day_of_week: 2, start_time: '10:00', subject_id: 's2' }],
  logs: [
    { subject_id: 's1', date: '2026-11-02', status: 'present' as const },
    { subject_id: 's2', date: '2026-11-03T00:00:00', status: 'absent' as const, is_override: true, notes: 'extra' },
  ],
  weekdayRules: [{ day_of_week: 6, follows_dow: 1 }],
  dateOverrides: [{ on_date: '2026-11-28', follows_dow: 5 }],
};

describe('backup round trip', () => {
  it('builds and parses back to the same content', () => {
    const r = parseBackup(JSON.stringify(buildBackup(src, new Date('2026-12-01T00:00:00Z'))));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.semester.name).toBe('Sem 5');
    expect(r.data.slots[0].start_time).toBe('09:00');
    expect(r.data.logs[1]).toMatchObject({ date: '2026-11-03', is_override: true, notes: 'extra' });
    expect(r.data.weekdayRules).toEqual(src.weekdayRules);
  });

  it('rejects files that are not backups', () => {
    expect(parseBackup('nope').ok).toBe(false);
    expect(parseBackup('{"app":"other"}').ok).toBe(false);
    expect(parseBackup(JSON.stringify({ ...buildBackup(src), version: 99 })).ok).toBe(false);
  });

  it('rejects invalid rows instead of guessing', () => {
    const b = buildBackup(src);
    expect(parseBackup(JSON.stringify({ ...b, logs: [{ subject_id: 's1', date: 'x', status: 'present' }] })).ok).toBe(false);
    expect(parseBackup(JSON.stringify({ ...b, subjects: [{ ...b.subjects[0], min_attendance_pct: 500 }] })).ok).toBe(false);
  });

  it('drops orphans and duplicate timetable slots', () => {
    const b = buildBackup(src);
    const r = parseBackup(JSON.stringify({
      ...b,
      slots: [...b.slots, { id: 'z', day_of_week: 1, start_time: '09:00', subject_id: 's2' }, { id: 'y', day_of_week: 3, start_time: '09:00', subject_id: 'gone' }],
      logs: [...b.logs, { subject_id: 'gone', date: '2026-11-04', status: 'present' }],
    }));
    expect(r.ok && r.data.slots.length).toBe(2);
    expect(r.ok && r.data.logs.length).toBe(2);
  });
});

describe('remapBackup', () => {
  it('gives every row a new id and rewires subject references', () => {
    const r = parseBackup(JSON.stringify(buildBackup(src)));
    if (!r.ok) throw new Error('parse');
    let n = 0;
    const rows = remapBackup(r.data, { semesterId: 'SEM', userId: 'U', newId: () => `id${++n}` });
    expect(rows.subjects.map((s) => s.id)).toEqual(['id1', 'id2']);
    expect(rows.slots[0]).toMatchObject({ semester_id: 'SEM', subject_id: 'id1' });
    expect(rows.logs[1]).toMatchObject({ user_id: 'U', subject_id: 'id2' });
    expect(new Set([...rows.subjects, ...rows.slots, ...rows.logs].map((x) => x.id)).size).toBe(6);
  });
});

describe('helpers', () => {
  it('chunks', () => expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]));
  it('uuid v4', () => expect(uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/));
});
