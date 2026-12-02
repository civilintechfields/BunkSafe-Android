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

describe('slot links and events', () => {
  const withEvents = {
    ...src,
    logs: [...src.logs, { subject_id: 's2', date: '2026-11-04', status: 'present' as const, is_override: true, slot_id: 'a' }],
    events: [
      { date: '2026-11-05', title: 'Tata Steel visit', kind: 'visit' as const, status: 'present' as const, slot_id: 'b', start_time: null, notes: 'bus at 8' },
      { date: '2026-11-06', title: 'Sports', kind: 'sports' as const, status: 'absent' as const, start_time: '15:00:00' },
    ],
  };

  it('round-trips slot_id on records and events', () => {
    const r = parseBackup(JSON.stringify(buildBackup(withEvents)));
    if (!r.ok) throw new Error(r.error);
    expect(r.data.logs[2]).toMatchObject({ slot_id: 'a', is_override: true });
    expect(r.data.logs[0].slot_id).toBeNull();
    expect(r.data.events).toHaveLength(2);
    expect(r.data.events[0]).toMatchObject({ title: 'Tata Steel visit', kind: 'visit', slot_id: 'b', notes: 'bus at 8' });
    expect(r.data.events[1]).toMatchObject({ status: 'absent', start_time: '15:00', slot_id: null });
  });

  it('still reads old backups that have no events or slot links', () => {
    const old = buildBackup(src) as unknown as Record<string, unknown>;
    delete old.events;
    const r = parseBackup(JSON.stringify(old));
    expect(r.ok && r.data.events).toEqual([]);
  });

  it('drops a slot link that points at a slot the backup does not have', () => {
    const b = buildBackup(withEvents);
    b.logs[2].slot_id = 'nope';
    const r = parseBackup(JSON.stringify(b));
    expect(r.ok && r.data.logs[2].slot_id).toBeNull();
  });

  it('rejects an invalid event instead of guessing', () => {
    const b = buildBackup(withEvents);
    expect(parseBackup(JSON.stringify({ ...b, events: [{ ...b.events[0], kind: 'party' }] })).ok).toBe(false);
    expect(parseBackup(JSON.stringify({ ...b, events: [{ ...b.events[0], status: 'cancelled' }] })).ok).toBe(false);
    expect(parseBackup(JSON.stringify({ ...b, events: 'x' })).ok).toBe(false);
  });

  it('remap rewires slot ids to the new slot rows', () => {
    const r = parseBackup(JSON.stringify(buildBackup(withEvents)));
    if (!r.ok) throw new Error('parse');
    let n = 0;
    const rows = remapBackup(r.data, { semesterId: 'SEM', userId: 'U', newId: () => `id${++n}` });
    const slotA = rows.slots[0].id;
    const slotB = rows.slots[1].id;
    expect(rows.logs[2].slot_id).toBe(slotA);
    expect(rows.logs[0].slot_id).toBeNull();
    expect(rows.events[0]).toMatchObject({ semester_id: 'SEM', slot_id: slotB, title: 'Tata Steel visit' });
    expect(rows.events[1].slot_id).toBeNull();
  });
});

describe('helpers', () => {
  it('chunks', () => expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]));
  it('uuid v4', () => expect(uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/));
});
