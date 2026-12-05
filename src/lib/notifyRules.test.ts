import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, buildSnapshot, dueNotifications, planNotifications, pruneSent, type Snapshot } from './notifyRules';
import type { AttendanceLog } from './attendanceEngine';

const subj = (id: string, name: string, min = 75, fos = 5) =>
  ({ id, name, category: 'theory' as const, min_attendance_pct: min, fos_buffer_pct: fos, slot_weight: 1 });
const mk = (subject_id: string, present: number, absent: number): AttendanceLog[] => [
  ...Array.from({ length: present }, (_, i) => ({ id: `p${subject_id}${i}`, subject_id, date: '2026-11-01', status: 'present' } as AttendanceLog)),
  ...Array.from({ length: absent }, (_, i) => ({ id: `a${subject_id}${i}`, subject_id, date: '2026-11-02', status: 'absent' } as AttendanceLog)),
];
const empty = { slots: [], weekdayRules: [], dateOverrides: [] };
const at = (h: number, m = 0) => new Date(2026, 10, 27, h, m); // Fri 27 Nov 2026
const on = { ...DEFAULT_PREFS, enabled: true };

describe('alert levels (min 75, FOS 5 => target 80)', () => {
  const lvl = (p: number, a: number) =>
    buildSnapshot({ ...empty, subjects: [subj('s', 'DBMS')], logs: mk('s', p, a) }, at(9)).alerts[0]?.level;
  it('82% is quiet', () => expect(lvl(82, 18)).toBeUndefined());
  it('81% warns (near FOS)', () => expect(lvl(81, 19)).toBe('FOS'));
  it('78% warns', () => expect(lvl(78, 22)).toBe('FOS'));
  it('75% exactly is still only a warning', () => expect(lvl(75, 25)).toBe('FOS'));
  it('74% is below minimum', () => expect(lvl(74, 26)).toBe('MIN'));
  it('no data = no alert', () => expect(lvl(0, 0)).toBeUndefined());
});

describe('daily reminder', () => {
  const snap: Snapshot = { date: '2026-11-27', unmarked: 2, total: 3, alerts: [], updatedAt: 0 };
  it('not before 8 PM', () => expect(dueNotifications(snap, on, {}, at(19, 59))).toHaveLength(0));
  it('fires at 8 PM with the exact text', () => {
    const [n] = dueNotifications(snap, on, {}, at(20, 0));
    expect(n.body).toBe("Today's attendance not tracked! Keep your streak safe.");
  });
  it('only once per day', () => expect(dueNotifications(snap, on, { '2026-11-27:reminder': true }, at(21))).toHaveLength(0));
  it('silent when everything is marked, on holidays, or snapshot is stale', () => {
    expect(dueNotifications({ ...snap, unmarked: 0 }, on, {}, at(21))).toHaveLength(0);
    expect(dueNotifications({ ...snap, total: 0, unmarked: 0 }, on, {}, at(21))).toHaveLength(0);
    expect(dueNotifications({ ...snap, date: '2026-11-26' }, on, {}, at(21))).toHaveLength(0);
  });
  it('respects the master switch', () => expect(dueNotifications(snap, DEFAULT_PREFS, {}, at(21))).toHaveLength(0));
});

describe('swapped / working-Saturday days', () => {
  it('a Saturday that follows Monday counts Monday classes as unmarked', () => {
    const sat = new Date(2026, 10, 28, 20, 5);
    const snap = buildSnapshot({
      subjects: [subj('s', 'DBMS')],
      slots: [{ id: 't1', day_of_week: 1, start_time: '09:00', subject_id: 's' }] as never,
      logs: [], weekdayRules: [],
      dateOverrides: [{ id: 'o', on_date: '2026-11-28', follows_dow: 1 }],
    }, sat);
    expect(snap.total).toBe(1);
    expect(snap.unmarked).toBe(1);
  });
});

describe('native planning', () => {
  const mon = { id: 't1', day_of_week: 1, start_time: '09:00', subject_id: 's' };
  const base = { subjects: [subj('s', 'DBMS')], slots: [mon] as never, weekdayRules: [], dateOverrides: [] };
  const noAlerts = mk('s', 20, 0);
  const sun = new Date(2026, 10, 29, 10, 0); // Sun 29 Nov 2026

  it('schedules reminders only on days with classes (Mon, not Sat/Sun)', () => {
    const p = planNotifications({ ...base, logs: noAlerts }, on, {}, sun, 14);
    const days = p.notices.filter((n) => n.tag === 'bunksafe-reminder').map((n) => n.at.getDay());
    expect(days.length).toBe(2);               // Mon 30 Nov, Mon 7 Dec
    expect(new Set(days)).toEqual(new Set([1]));
    expect(p.notices[0].at.getHours()).toBe(20);
  });
  it("drops today's reminder once everything is marked", () => {
    const mon30 = new Date(2026, 10, 30, 9, 0);
    const unmarked = planNotifications({ ...base, logs: noAlerts }, on, {}, mon30, 1);
    expect(unmarked.notices.filter((n) => n.tag === 'bunksafe-reminder')).toHaveLength(1);
    const marked = planNotifications({ ...base, logs: [...noAlerts, { id: 'x', subject_id: 's', date: '2026-11-30', status: 'present' } as AttendanceLog] }, on, {}, mon30, 1);
    expect(marked.notices.filter((n) => n.tag === 'bunksafe-reminder')).toHaveLength(0);
  });
  it('working Saturday (follows Monday) gets a reminder', () => {
    const fri = new Date(2026, 10, 27, 10, 0);
    const p = planNotifications({ ...base, logs: noAlerts, dateOverrides: [{ id: 'o', on_date: '2026-11-28', follows_dow: 1 }] }, on, {}, fri, 3);
    expect(p.notices.filter((n) => n.tag === 'bunksafe-reminder').map((n) => n.at.getDate())).toEqual([28]);
  });
  it('alerts: 8 AM daily; immediate once if set changes after 8 AM', () => {
    const low = mk('s', 78, 22); // 78% -> FOS warning
    const early = planNotifications({ ...base, logs: low }, on, {}, new Date(2026, 10, 29, 7, 0));
    expect(early.notices.filter((n) => n.tag === 'bunksafe-alert')).toHaveLength(7);
    const late = planNotifications({ ...base, logs: low }, on, {}, sun);
    const a = late.notices.filter((n) => n.tag === 'bunksafe-alert');
    expect(a).toHaveLength(7);                 // 1 immediate + 6 future mornings
    expect(a[0].at.getTime()).toBeLessThan(sun.getTime() + 5000);
    const again = planNotifications({ ...base, logs: low }, on, Object.fromEntries(late.markSent.map((k) => [k, true as const])), sun);
    expect(again.notices.filter((n) => n.tag === 'bunksafe-alert')).toHaveLength(6); // no duplicate immediate
  });
  it('nothing when disabled; prune keeps today and future keys', () => {
    expect(planNotifications({ ...base, logs: mk('s', 78, 22) }, DEFAULT_PREFS, {}, sun).notices).toHaveLength(0);
    expect(pruneSent({ '2026-11-28:reminder': true, '2026-11-29:reminder': true, '2026-12-01:alerts:x': true }, sun))
      .toEqual({ '2026-11-29:reminder': true, '2026-12-01:alerts:x': true });
  });
});

describe('per-class reminders (with action buttons)', () => {
  const mon = [
    { id: 'm1', day_of_week: 1, start_time: '09:00', subject_id: 's' },
    { id: 'm2', day_of_week: 1, start_time: '11:30:00', subject_id: 't' },
  ];
  const base = { subjects: [subj('s', 'DBMS'), subj('t', 'Maths')], slots: mon as never, weekdayRules: [], dateOverrides: [], logs: [] as AttendanceLog[] };
  const cls = { ...on, reminder: false, alerts: false, classReminder: true, classLeadMin: 10 };
  const sun = new Date(2026, 10, 29, 10, 0);        // Sun 29 Nov 2026 (next Monday = 30 Nov)
  const classNotices = (p: ReturnType<typeof planNotifications>) => p.notices.filter((n) => n.tag === 'bunksafe-class');

  it('is off by default', () => {
    expect(classNotices(planNotifications(base, { ...on, alerts: false, reminder: false }, {}, sun))).toHaveLength(0);
  });
  it('schedules one notice per class, N minutes before, naming the subject and carrying the target', () => {
    const n = classNotices(planNotifications(base, cls, {}, sun, 14));
    expect(n).toHaveLength(2);                       // 2 classes on Mon 30 Nov (Mon 7 Dec is beyond the 7-day window)
    expect(n[0].title).toBe('DBMS');
    expect(n[0].at).toEqual(new Date(2026, 10, 30, 8, 50));
    expect(n[1].at).toEqual(new Date(2026, 10, 30, 11, 20));
    expect(n[0].target).toEqual({ date: '2026-11-30', slotId: 'm1', subjectId: 's' });
    expect(new Set(n.map((x) => x.id)).size).toBe(2); // unique ids
  });
  it('lead of 0 fires at the start', () => {
    const n = classNotices(planNotifications(base, { ...cls, classLeadMin: 0 }, {}, sun, 2));
    expect(n[0].at).toEqual(new Date(2026, 10, 30, 9, 0));
  });
  it('skips classes that already started, are already marked, or are cancelled', () => {
    const mon30 = new Date(2026, 10, 30, 9, 0);      // 09:00 class is underway, 11:30 is ahead
    expect(classNotices(planNotifications(base, cls, {}, mon30, 1)).map((x) => x.target!.slotId)).toEqual(['m2']);
    const marked = [{ id: 'x', subject_id: 't', date: '2026-11-30', status: 'present' } as AttendanceLog];
    expect(classNotices(planNotifications({ ...base, logs: marked }, cls, {}, new Date(2026, 10, 30, 7, 0), 1)).map((x) => x.target!.slotId)).toEqual(['m1']);
    const cancelled = [{ id: 'c', subject_id: 's', date: '2026-11-30', status: 'cancelled' } as AttendanceLog];
    expect(classNotices(planNotifications({ ...base, logs: cancelled }, cls, {}, new Date(2026, 10, 30, 7, 0), 1)).map((x) => x.target!.slotId)).toEqual(['m2']);
  });
  it('only plans a week ahead and honours a day that follows another timetable', () => {
    expect(classNotices(planNotifications(base, cls, {}, sun, 30))).toHaveLength(2);   // window is 29 Nov-5 Dec, so only Mon 30 Nov
    const sat = classNotices(planNotifications({ ...base, dateOverrides: [{ id: 'o', on_date: '2026-12-05', follows_dow: 1 }] }, cls, {}, sun, 14));
    expect(sat.some((x) => x.target!.date === '2026-12-05')).toBe(true);
  });
});

describe('events and the unmarked count', () => {
  // Fri 27 Nov 2026
  const slots = [
    { id: 'a', day_of_week: 5, start_time: '09:00', subject_id: 's' },
    { id: 'b', day_of_week: 5, start_time: '10:00', subject_id: 's' },
  ];
  const base = { slots, weekdayRules: [], dateOverrides: [], subjects: [subj('s', 'DBMS')], logs: [] as AttendanceLog[] };
  it('a slot an event took over is not an unmarked class', () => {
    expect(buildSnapshot(base, at(9)).unmarked).toBe(2);
    const ev = [{ id: 'e', date: '2026-11-27', title: 'Seminar', kind: 'seminar' as const, status: 'present' as const, slot_ids: ['b'], counts_as_od: false, start_time: null, notes: null }];
    const snap = buildSnapshot({ ...base, events: ev }, at(9));
    expect(snap.total).toBe(1);
    expect(snap.unmarked).toBe(1);
  });
});
