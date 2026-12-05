import { describe, expect, it } from 'vitest';
import { foldIcsLine, recordRows, recordsCsv, slug, summaryRows, timetableIcs, toCsv, type ExportInput } from './exportData';

const input: ExportInput = {
  semesterName: 'Sem 5',
  subjects: [
    { id: 's1', name: 'Maths, Advanced', category: 'theory', min_attendance_pct: 75, fos_buffer_pct: 5, slot_weight: 1 },
    { id: 's2', name: 'Physics Lab', category: 'practical', min_attendance_pct: 75, fos_buffer_pct: 5, slot_weight: 2 },
  ],
  slots: [
    { id: 'a', day_of_week: 1, start_time: '09:00', subject_id: 's1' },
    { id: 'b', day_of_week: 2, start_time: '14:00', subject_id: 's2' },
  ],
  logs: [
    { id: 'l1', subject_id: 's1', date: '2026-11-02', status: 'present' },        // a Monday
    { id: 'l2', subject_id: 's2', date: '2026-11-02', status: 'absent', is_override: true, notes: '=cmd' },
  ],
  weekdayRules: [{ id: 'r', day_of_week: 6, follows_dow: 1 }],
  dateOverrides: [],
};

describe('events in the register', () => {
  const withEvents: ExportInput = {
    ...input,
    events: [
      { id: 'e1', date: '2026-11-02', title: 'Tata Steel visit', kind: 'visit', status: 'present', slot_ids: ['a'], counts_as_od: false, start_time: null, notes: null },
      { id: 'e2', date: '2026-11-09', title: 'Sports', kind: 'sports', status: 'absent', slot_ids: [], counts_as_od: false, start_time: '15:00', notes: 'inter-college' },
    ],
  };
  it('lists events with their kind, and the slot they took over drops out', () => {
    const rows = recordRows(withEvents);
    const ev = rows.filter((r) => r.category.startsWith('Event'));
    expect(ev).toHaveLength(2);
    expect(ev[0]).toMatchObject({ subject: 'Tata Steel visit', category: 'Event: Industrial visit', status: 'Present', time: '09:00', extra: false });
    expect(ev[1]).toMatchObject({ date: '2026-11-09', status: 'Absent', time: '15:00', extra: true, notes: 'inter-college' });
    expect(rows.map((r) => r.date)).toEqual([...rows.map((r) => r.date)].sort());
  });
  it('never touches the percentages', () => {
    expect(summaryRows(withEvents)).toEqual(summaryRows(input));
  });
});

describe('records / csv', () => {
  it('lists logged classes with their slot time and flags extras', () => {
    const rows = recordRows(input);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ date: '2026-11-02', weekday: 'Monday', time: '09:00', subject: 'Maths, Advanced', status: 'Present', extra: false });
    expect(rows[1]).toMatchObject({ time: '', status: 'Absent', extra: true });
  });
  it('escapes csv cells and neutralises formulas', () => {
    const csv = recordsCsv(input);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Maths, Advanced"');
    expect(csv).toContain("'=cmd");
    expect(toCsv(['a'], [['he said "hi"']])).toContain('"he said ""hi"""');
  });
});

describe('summary', () => {
  it('computes per-subject numbers', () => {
    const [m, p] = summaryRows(input);
    expect(m).toMatchObject({ name: 'Maths, Advanced', attended: 1, conducted: 1, pct: 100, status: 'Safe' });
    expect(p.pct).toBe(0);
    expect(p.status).toBe('Below minimum');
  });
});

describe('ics', () => {
  const ics = timetableIcs(input, { durationMin: 50, untilIso: '2026-12-31', from: new Date(2026, 10, 30, 8), now: new Date(Date.UTC(2026, 10, 30, 8)) });
  it('is a valid calendar with CRLF lines', () => {
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });
  it('repeats weekly on the right weekday until the end date', () => {
    expect(ics).toContain('DTSTART:20261130T090000');            // Mon 30 Nov 2026
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231T235959');
    expect(ics).toContain('SUMMARY:Maths\\, Advanced');
  });
  it('multiplies duration by slot weight (2-hour lab)', () => {
    expect(ics).toContain('DTSTART:20261201T140000');
    expect(ics).toContain('DTEND:20261201T154000');              // 50 min x 2
  });
  it('gives a weekday that follows another the other day\'s classes', () => {
    expect(ics).toContain('DTSTART:20261205T090000');            // Saturday runs Monday's timetable
    expect(ics).toContain('BYDAY=SA');
  });
  it('folds long lines without cutting a character', () => {
    const f = foldIcsLine('SUMMARY:' + 'é'.repeat(60));
    expect(f.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(f.replace(/\r\n /g, '')).toBe('SUMMARY:' + 'é'.repeat(60));
  });
});

describe('slug', () => {
  it('makes safe file names', () => expect(slug(' Sem 5 / 2026! ')).toBe('Sem-5-2026'));
});
