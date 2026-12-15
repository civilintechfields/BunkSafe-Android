import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { activeSlots, slotActiveOn, toISODate } from '../lib/attendanceEngine';
import type {
  AttendanceLog,
  AttendanceStatus,
  ScheduleEntry,
  SubjectCategory,
  TimetableSlot,
} from '../lib/attendanceEngine';
import type { DateOverride, WeekdayRule } from '../lib/dayRules';
import { logsWithEventOD, normalizeEvent, type CustomEvent, type EventStatus, type NewEvent } from '../lib/customEvents';
import { normalizeHoliday, type Holiday, type NewHoliday } from '../lib/holidays';
import { cacheKey, kvDeleteMany, kvGetMany, kvSetMany, outboxKey } from '../lib/offlineStore';
import { chunk, remapBackup, type BackupData } from '../lib/backup';
import { isRetryable, newId, runOp, type NewOp, type Op, type OpResult } from '../lib/offlineSync';

export interface Subject {
  id: string;
  semester_id: string;
  name: string;
  category: SubjectCategory;
  min_attendance_pct: number;
  fos_buffer_pct: number;
  slot_weight: number;
  /** true = not counted in the total attendance (needs migration 006; absent/false otherwise). */
  exclude_from_total?: boolean;
  /** Corrections on top of the daily marks (needs migration 007). */
  adj_conducted?: number;
  adj_attended?: number;
}
export type SubjectInput = Omit<Subject, 'id' | 'semester_id'>;
export interface Semester { id: string; name: string }
export type NewLog = Pick<AttendanceLog, 'subject_id' | 'date' | 'status'> &
  Partial<Pick<AttendanceLog, 'is_override' | 'notes' | 'slot_id'>>;
export type Data = ReturnType<typeof useAttendance>;
export interface ImportInput {
  subjects: { name: string; category: SubjectCategory }[];
  slots: { day_of_week: number; start_time: string; subject: string }[];
  /** Delete every existing weekly slot first. Subjects and attendance logs are never touched. */
  replaceSlots: boolean;
}
export interface ImportResult { subjectsAdded: number; slotsAdded: number; slotsSkipped: number }

/** Everything the UI shows. Mirrored to IndexedDB so it is available with no network. */
interface Snap {
  semester: Semester | null;
  subjects: Subject[];
  slots: TimetableSlot[];
  logs: AttendanceLog[];
  weekdayRules: WeekdayRule[];
  dateOverrides: DateOverride[];
  /** false until the day-rules SQL migration has been run (the app works without it). */
  rulesReady: boolean;
  /** Custom events (seminar, sports...). Never counted in any percentage. */
  events: CustomEvent[];
  /** false until migration 003 (replace-a-class + custom events) has been run; the app works without it. */
  eventsReady: boolean;
  /** Date-range holidays. */
  holidays: Holiday[];
  /** false until migration 004 (timetable versions, holiday ranges, OD events) has been run. */
  v4Ready: boolean;
}
const EMPTY: Snap = {
  semester: null, subjects: [], slots: [], logs: [], weekdayRules: [], dateOverrides: [], rulesReady: true,
  events: [], eventsReady: true, holidays: [], v4Ready: true,
};

const PULL_EVERY_MS = 60_000;
const RETRY_EVERY_MS = 20_000;
const PAGE = 1000; // PostgREST returns at most 1000 rows per request

/** Postgres 42P01 / PostgREST PGRST205: the table has not been created yet. */
/** A friendlier message when the exclude-from-total column is missing (migration 006 not run yet). */
const friendlySaveError = (message: string) =>
  /adj_(conducted|attended)/i.test(message)
    ? 'Fixing totals needs migration 007. Run supabase/migrations/007_subject_adjustments.sql in the Supabase SQL editor.'
    : /exclude_from_total/i.test(message) ? 'Excluding a subject from the total needs migration 006. Run supabase/migrations/006_exclude_from_total.sql in the Supabase SQL editor.' : message;

const isMissingTable = (e: { code?: string; message: string }) =>
  e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache/i.test(e.message);

type Fetched = { ok: true; snap: Snap } | { ok: false; retry: boolean; message: string };
const fail = (e: { message: string; code?: string }, status: number): Fetched =>
  ({ ok: false, retry: isRetryable({ ...e, status }), message: e.message });

/** Downloads the active semester and everything in it. */
async function fetchAll(userId: string): Promise<Fetched> {
  const p = await supabase.from('profiles').select('active_semester_id').eq('id', userId).maybeSingle();
  if (p.error) return fail(p.error, p.status);

  let semId: string | null = p.data?.active_semester_id ?? null;
  if (!semId) {
    const c = await supabase.from('semesters').insert({ user_id: userId, name: 'Semester 1' }).select('id').single();
    if (c.error || !c.data) return fail(c.error ?? { message: 'Could not create semester' }, c.status);
    const u = await supabase.from('profiles').upsert({ id: userId, active_semester_id: c.data.id });
    if (u.error) return fail(u.error, u.status);
    semId = c.data.id as string;
  }

  const [sem, sub, sl, wr, dov, ev, hol] = await Promise.all([
    supabase.from('semesters').select('id,name').eq('id', semId).single(),
    supabase.from('subjects').select('*').eq('semester_id', semId).order('name'),
    supabase.from('timetable_slots').select('*').eq('semester_id', semId),
    supabase.from('weekday_rules').select('*').eq('semester_id', semId),
    supabase.from('date_overrides').select('*').eq('semester_id', semId),
    supabase.from('custom_events').select('*').eq('semester_id', semId),
    supabase.from('holidays').select('*').eq('semester_id', semId),
  ]);
  const bad = [sem, sub, sl].find((r) => r.error);
  if (bad?.error) return fail(bad.error, bad.status);

  const subjects = (sub.data ?? []).map((s) => ({
    ...s,
    min_attendance_pct: Number(s.min_attendance_pct),
    fos_buffer_pct: Number(s.fos_buffer_pct),
  })) as Subject[];

  const logs: AttendanceLog[] = [];
  if (subjects.length) {
    const ids = subjects.map((s) => s.id);
    for (let from = 0; ; from += PAGE) {
      const r = await supabase.from('attendance_logs').select('*').in('subject_id', ids)
        .order('id').range(from, from + PAGE - 1);
      if (r.error) return fail(r.error, r.status);
      logs.push(...(r.data as AttendanceLog[]));
      if (r.data.length < PAGE) break;
    }
  }

  // Day rules are optional: a missing table just turns the feature off instead of breaking the app.
  const ruleErr = wr.error ?? dov.error;
  if (ruleErr && !isMissingTable(ruleErr)) return fail(ruleErr, (wr.error ? wr.status : dov.status));

  // Events are optional too: without migration 003 the table is missing and the feature stays off.
  if (ev.error && !isMissingTable(ev.error)) return fail(ev.error, ev.status);
  // Holidays, timetable versions and OD events arrive together with migration 004.
  if (hol.error && !isMissingTable(hol.error)) return fail(hol.error, hol.status);

  return {
    ok: true,
    snap: {
      semester: sem.data as Semester,
      subjects,
      slots: sl.data as TimetableSlot[],
      logs,
      weekdayRules: ruleErr ? [] : (wr.data as WeekdayRule[]),
      dateOverrides: ruleErr ? [] : (dov.data as DateOverride[]),
      rulesReady: !ruleErr,
      events: ev.error ? [] : (ev.data as Record<string, unknown>[]).map(normalizeEvent),
      eventsReady: !ev.error,
      holidays: hol.error ? [] : (hol.data as Record<string, unknown>[]).map(normalizeHoliday),
      v4Ready: !hol.error,
    },
  };
}

const sameTime = (a: string, b: string) => a.slice(0, 5) === b.slice(0, 5);

/**
 * Single data layer, offline-first.
 *  - The UI always reads a local snapshot (kept in IndexedDB), so every screen works with no network.
 *  - Every change is applied to the snapshot at once and queued; the queue is replayed to Supabase
 *    in order whenever the network is available, then the snapshot is refreshed from the server.
 */
export function useAttendance(userId: string) {
  const [snap, setSnap] = useState<Snap>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [pending, setPending] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [lastSynced, setLastSynced] = useState<number | null>(null);

  const snapRef = useRef<Snap>(EMPTY);
  const outboxRef = useRef<Op[]>([]);
  /** bumped on every local change; a server refresh that started before a change is discarded. */
  const versionRef = useRef(0);
  const readyRef = useRef(false);
  const flushing = useRef(false);
  const lastPullAt = useRef(0);
  const writeChain = useRef<Promise<void>>(Promise.resolve());

  const apply = useCallback((s: Snap) => { snapRef.current = s; setSnap(s); }, []);

  /** Writes snapshot + queue together; writes are serialised so the newest state always lands last. */
  const persist = useCallback(() => {
    if (!readyRef.current) return;
    writeChain.current = writeChain.current.then(() => kvSetMany([
      [cacheKey(userId), { ...snapRef.current, savedAt: Date.now() }],
      [outboxKey(userId), outboxRef.current],
    ]));
  }, [userId]);

  // ------------------------------------------------------------- server -> device
  /** Replaces the local snapshot with the server's. Returns true when it was applied. */
  const pull = useCallback(async (): Promise<boolean> => {
    const start = versionRef.current;
    let r: Fetched;
    try { r = await fetchAll(userId); } catch (e) { r = { ok: false, retry: true, message: String(e) }; }
    if (!r.ok) {
      if (r.retry) setOnline(false); else setError(r.message);
      return false;
    }
    setOnline(true);
    lastPullAt.current = Date.now();
    // The user changed something while we were downloading: keep their version, the next sync reconciles.
    if (versionRef.current !== start || outboxRef.current.length) return false;
    readyRef.current = true;
    apply(r.snap);
    setLastSynced(Date.now());
    persist();
    return true;
  }, [userId, apply, persist]);

  // ------------------------------------------------------------- device -> server
  /** Replays queued changes in order, then refreshes from the server. */
  const flush = useCallback(async (): Promise<void> => {
    if (flushing.current || !outboxRef.current.length) return;
    flushing.current = true;
    setSyncing(true);
    let failed = 0;
    let lastMsg = '';
    let stalled = false;
    try {
      const { data } = await supabase.auth.getSession(); // also refreshes an expired token
      if (!data.session) {
        stalled = true;
      } else {
        while (outboxRef.current.length) {
          const op = outboxRef.current[0];
          let res: OpResult;
          try { res = await runOp(op); } catch (e) { res = { ok: false, retry: true, message: String(e) }; }
          if (!res.ok && res.retry) { stalled = true; break; }
          if (!res.ok) { failed++; lastMsg = res.message; } // permanent: the server will never accept it
          outboxRef.current = outboxRef.current.filter((o) => o.id !== op.id);
          setPending(outboxRef.current.length);
          persist();
        }
      }
    } catch {
      stalled = true;
    } finally {
      flushing.current = false;
      setSyncing(false);
    }
    if (stalled) { setOnline(false); return; }
    setOnline(true);
    if (failed) {
      setError(`${failed} change${failed > 1 ? 's' : ''} made offline could not be saved (${friendlySaveError(lastMsg)}). Your data was refreshed from the server.`);
    }
    if (!outboxRef.current.length) await pull();
  }, [persist, pull]);

  /** Push anything pending, otherwise refresh (throttled unless `force`). */
  const sync = useCallback(async (force = false) => {
    if (!force && !navigator.onLine) { setOnline(false); return; }
    if (outboxRef.current.length) await flush();
    else if (force || Date.now() - lastPullAt.current > PULL_EVERY_MS) await pull();
  }, [flush, pull]);

  // ------------------------------------------------------------------- startup
  useEffect(() => {
    let dead = false;
    (async () => {
      const [c, o] = await kvGetMany([cacheKey(userId), outboxKey(userId)]);
      if (dead) return;
      outboxRef.current = Array.isArray(o) ? (o as Op[]) : [];
      setPending(outboxRef.current.length);
      if (c) {
        const { savedAt, ...cached } = c as Snap & { savedAt?: number };
        readyRef.current = true;
        apply({ ...EMPTY, ...cached });
        setLastSynced(savedAt ?? null);
        setLoading(false); // open instantly from the cache, refresh in the background
      }
      await sync(true);
      if (!dead) setLoading(false);
    })();
    return () => { dead = true; };
  }, [userId, apply, sync]);

  // Come back online / return to the app / keep retrying while changes are waiting.
  useEffect(() => {
    const onOnline = () => { setOnline(true); void sync(true); };
    const onOffline = () => setOnline(false);
    const onVisible = () => { if (document.visibilityState === 'visible') void sync(); };
    const timer = window.setInterval(() => { if (outboxRef.current.length) void sync(); }, RETRY_EVERY_MS);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [sync]);

  /** Apply a change locally right now and queue it for the server. */
  const commit = (fn: (s: Snap) => Snap, ops: NewOp[] = []) => {
    versionRef.current++;
    apply(fn(snapRef.current));
    if (ops.length) {
      outboxRef.current = [...outboxRef.current, ...ops.map((o) => ({ ...o, id: newId() }) as Op)];
      setPending(outboxRef.current.length);
    }
    persist();
    if (ops.length) void sync();
  };

  // ---------------------------------------------------------------- logs
  const addLogs = async (rows: NewLog[]) => {
    if (!rows.length) return true;
    const made = rows.map((r) => ({ ...r, id: newId() })) as AttendanceLog[];
    commit(
      (s) => ({ ...s, logs: [...s.logs, ...made] }),
      [{ kind: 'upsert', table: 'attendance_logs', row: made.map((l) => ({ ...l, user_id: userId })) }],
    );
    return true;
  };

  /** 1-tap toggle: same status again removes the log (back to "unmarked"). */
  const setStatus = async (entry: ScheduleEntry, date: string, status: AttendanceStatus) => {
    const cur = entry.log;
    if (!cur?.id) { await addLogs([{ subject_id: entry.subjectId, date, status, is_override: false }]); return; }
    const id = cur.id;
    if (cur.status === status) {
      commit((s) => ({ ...s, logs: s.logs.filter((l) => l.id !== id) }),
        [{ kind: 'delete', table: 'attendance_logs', match: { id } }]);
    } else {
      commit((s) => ({ ...s, logs: s.logs.map((l) => (l.id === id ? { ...l, status } : l)) }),
        [{ kind: 'update', table: 'attendance_logs', match: { id }, patch: { status } }]);
    }
  };

  /** Removes logs for good (a mistaken extra class, or a whole day's records). */
  const deleteLogs = async (ids: string[]) => {
    const gone = new Set(ids);
    if (!gone.size) return true;
    commit((s) => ({ ...s, logs: s.logs.filter((l) => !l.id || !gone.has(l.id)) }),
      [...gone].map((id) => ({ kind: 'delete' as const, table: 'attendance_logs', match: { id } })));
    return true;
  };
  const deleteLog = (id: string) => deleteLogs([id]);

  /**
   * Puts `subjectId` INTO the timetable slot of `entry` (a substitute teacher / swapped lecture).
   * The slot keeps one record, now for the new subject: the original is not cancelled and the
   * substitute is not an "extra" class. Reuses the slot's existing record if it already has one.
   */
  const replaceSlot = async (
    entry: ScheduleEntry, date: string, subjectId: string, status: AttendanceStatus, notes: string | null,
  ): Promise<boolean> => {
    if (!entry.slotId || !snapRef.current.eventsReady) return false;
    const timetableSubject = entry.originalSubjectId ?? entry.subjectId;
    const patch = { subject_id: subjectId, status, is_override: subjectId !== timetableSubject, slot_id: entry.slotId, notes };
    const id = entry.log?.id;
    if (!id) return addLogs([{ ...patch, date }]);
    commit((s) => ({ ...s, logs: s.logs.map((l) => (l.id === id ? { ...l, ...patch } : l)) }),
      [{ kind: 'update', table: 'attendance_logs', match: { id }, patch: { ...patch } }]);
    return true;
  };

  // -------------------------------------------------------------- events
  /** What goes to the database. `slot_id` (first slot) keeps working without migration 004. */
  const eventColumns = (e: Partial<NewEvent>): Record<string, unknown> => {
    const v4 = snapRef.current.v4Ready;
    return {
      ...(e.date !== undefined ? { date: e.date } : {}),
      ...(e.title !== undefined ? { title: e.title } : {}),
      ...(e.kind !== undefined ? { kind: e.kind } : {}),
      ...(e.status !== undefined ? { status: e.status } : {}),
      ...(e.start_time !== undefined ? { start_time: e.start_time } : {}),
      ...(e.notes !== undefined ? { notes: e.notes } : {}),
      ...(e.slot_ids !== undefined ? { slot_id: e.slot_ids[0] ?? null, ...(v4 ? { slot_ids: e.slot_ids } : {}) } : {}),
      ...(e.counts_as_od !== undefined && v4 ? { counts_as_od: e.counts_as_od } : {}),
    };
  };

  const addEvent = async (input: NewEvent): Promise<boolean> => {
    const sem = snapRef.current.semester;
    if (!sem || !snapRef.current.eventsReady) return false;
    const row: CustomEvent = { ...input, id: newId() };
    commit((s) => ({ ...s, events: [...s.events, row] }),
      [{ kind: 'upsert', table: 'custom_events', row: { id: row.id, semester_id: sem.id, ...eventColumns(input) } }]);
    return true;
  };

  /** Edits an event in place (title, kind, status, note, time, OD, slots). */
  const updateEvent = async (id: string, patch: Partial<NewEvent>): Promise<boolean> => {
    commit((s) => ({ ...s, events: s.events.map((e) => (e.id === id ? { ...e, ...patch } : e)) }),
      [{ kind: 'update', table: 'custom_events', match: { id }, patch: eventColumns(patch) }]);
    return true;
  };

  const setEventStatus = async (id: string, status: EventStatus) => {
    commit((s) => ({ ...s, events: s.events.map((e) => (e.id === id ? { ...e, status } : e)) }),
      [{ kind: 'update', table: 'custom_events', match: { id }, patch: { status } }]);
  };

  const deleteEvents = async (ids: string[]): Promise<boolean> => {
    const gone = new Set(ids);
    if (!gone.size) return true;
    commit((s) => ({ ...s, events: s.events.filter((e) => !gone.has(e.id)) }),
      [...gone].map((id) => ({ kind: 'delete' as const, table: 'custom_events', match: { id } })));
    return true;
  };

  // ------------------------------------------------------------ holidays
  const addHoliday = async (h: NewHoliday): Promise<boolean> => {
    const sem = snapRef.current.semester;
    if (!sem || !snapRef.current.v4Ready) return false;
    const row: Holiday = { ...h, id: newId() };
    commit((x) => ({ ...x, holidays: [...x.holidays, row] }),
      [{ kind: 'upsert', table: 'holidays', row: { ...row, semester_id: sem.id } }]);
    return true;
  };

  const updateHoliday = async (id: string, patch: Partial<NewHoliday>): Promise<boolean> => {
    commit((x) => ({ ...x, holidays: x.holidays.map((h) => (h.id === id ? { ...h, ...patch } : h)) }),
      [{ kind: 'update', table: 'holidays', match: { id }, patch: { ...patch } }]);
    return true;
  };

  const removeHoliday = async (id: string): Promise<boolean> => {
    commit((x) => ({ ...x, holidays: x.holidays.filter((h) => h.id !== id) }),
      [{ kind: 'delete', table: 'holidays', match: { id } }]);
    return true;
  };

  // ------------------------------------------------------------ subjects
  const saveSubject = async (id: string | null, input: SubjectInput) => {
    const sem = snapRef.current.semester;
    if (!sem) return;
    if (id) {
      commit((s) => ({ ...s, subjects: s.subjects.map((x) => (x.id === id ? { ...x, ...input } : x)) }),
        [{ kind: 'update', table: 'subjects', match: { id }, patch: { ...input } }]);
    } else {
      const row: Subject = { ...input, id: newId(), semester_id: sem.id };
      commit((s) => ({ ...s, subjects: [...s.subjects, row] }),
        [{ kind: 'upsert', table: 'subjects', row: { ...row } }]);
    }
  };

  /** Sets the corrections that make a subject's totals match the university table (0 / 0 removes them). Needs migration 007. */
  const adjustSubject = async (id: string, adj_conducted: number, adj_attended: number) => {
    commit((s) => ({ ...s, subjects: s.subjects.map((x) => (x.id === id ? { ...x, adj_conducted, adj_attended } : x)) }),
      [{ kind: 'update', table: 'subjects', match: { id }, patch: { adj_conducted, adj_attended } }]);
  };

  const deleteSubject = async (id: string) => {
    commit( // the server cascades to slots + logs
      (s) => ({
        ...s,
        subjects: s.subjects.filter((x) => x.id !== id),
        slots: s.slots.filter((x) => x.subject_id !== id),
        logs: s.logs.filter((l) => l.subject_id !== id),
      }),
      [{ kind: 'delete', table: 'subjects', match: { id } }],
    );
  };

  // --------------------------------------------------------------- slots
  // `from` = the first date the change applies to. null/undefined = the whole semester (the past
  // changes too). With a date, the old slot ends the day before and a new one starts, so days
  // already behind you keep the timetable they actually had. Needs migration 004.
  const dayBefore = (iso: string) => {
    const d = new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) - 1);
    return toISODate(d);
  };

  const addSlot = async (day_of_week: number, start_time: string, subject_id: string, from?: string | null) => {
    const { semester: sem, v4Ready, slots } = snapRef.current;
    if (!sem) return;
    const when = from && v4Ready ? from : null;
    if (slots.some((x) => x.day_of_week === day_of_week && sameTime(x.start_time, start_time) && slotActiveOn(x, when ?? toISODate(new Date())))) {
      setError('There is already a slot at that time on that day.');
      return;
    }
    const row = { id: newId(), semester_id: sem.id, day_of_week, start_time, subject_id, ...(when ? { effective_from: when } : {}) };
    commit((s) => ({ ...s, slots: [...s.slots, row] }), [{ kind: 'upsert', table: 'timetable_slots', row: { ...row } }]);
  };

  const updateSlot = async (id: string, patch: Partial<Pick<TimetableSlot, 'start_time' | 'subject_id'>>, from?: string | null) => {
    const { semester: sem, v4Ready, slots } = snapRef.current;
    const cur = slots.find((x) => x.id === id);
    if (!cur) return;
    const starts = cur.effective_from?.slice(0, 10) ?? null;
    const inPlace = !sem || !v4Ready || !from || (starts !== null && starts >= from);
    const checkDate = inPlace ? toISODate(new Date()) : from!;
    if (patch.start_time && slots.some(
      (x) => x.id !== id && x.day_of_week === cur.day_of_week && sameTime(x.start_time, patch.start_time!) && slotActiveOn(x, checkDate),
    )) {
      setError('There is already a slot at that time on that day.');
      return;
    }
    if (inPlace) {
      commit((s) => ({ ...s, slots: s.slots.map((x) => (x.id === id ? { ...x, ...patch } : x)) }),
        [{ kind: 'update', table: 'timetable_slots', match: { id }, patch: { ...patch } }]);
      return;
    }
    // end the old slot the day before, start a copy with the change
    const ends = dayBefore(from!);
    const copy = {
      id: newId(), semester_id: sem.id, day_of_week: cur.day_of_week,
      start_time: patch.start_time ?? cur.start_time, subject_id: patch.subject_id ?? cur.subject_id,
      effective_from: from!, effective_to: cur.effective_to ?? null,
    };
    commit((s) => ({ ...s, slots: [...s.slots.map((x) => (x.id === id ? { ...x, effective_to: ends } : x)), copy] }),
      [
        { kind: 'update', table: 'timetable_slots', match: { id }, patch: { effective_to: ends } },
        { kind: 'upsert', table: 'timetable_slots', row: { ...copy } },
      ]);
  };

  const removeSlot = async (id: string, from?: string | null) => {
    const { v4Ready, slots } = snapRef.current;
    const cur = slots.find((x) => x.id === id);
    const starts = cur?.effective_from?.slice(0, 10) ?? null;
    if (cur && v4Ready && from && !(starts !== null && starts >= from)) {
      // end it the day before `from`; earlier days keep it
      const ends = dayBefore(from);
      commit((s) => ({ ...s, slots: s.slots.map((x) => (x.id === id ? { ...x, effective_to: ends } : x)) }),
        [{ kind: 'update', table: 'timetable_slots', match: { id }, patch: { effective_to: ends } }]);
      return;
    }
    commit((s) => ({
      ...s,
      slots: s.slots.filter((x) => x.id !== id),
      // the server sets slot_id to null on records that pointed at this slot; mirror that here
      logs: s.logs.map((l) => (l.slot_id === id ? { ...l, slot_id: null } : l)),
      events: s.events.map((e) => (e.slot_ids.includes(id) ? { ...e, slot_ids: e.slot_ids.filter((x) => x !== id) } : e)),
    }), [{ kind: 'delete', table: 'timetable_slots', match: { id } }]);
  };

  // ---------------------------------------------------------- day rules
  /** Recurring: every `dow` runs `follows`'s timetable. `null` removes the rule. */
  const setWeekdayRule = async (dow: number, follows: number | null) => {
    const sem = snapRef.current.semester;
    if (!sem) return false;
    if (!snapRef.current.rulesReady) { setError('Day rules are not set up yet (run the 002 migration).'); return false; }
    if (follows === null || follows === dow) {
      commit((s) => ({ ...s, weekdayRules: s.weekdayRules.filter((r) => r.day_of_week !== dow) }),
        [{ kind: 'delete', table: 'weekday_rules', match: { semester_id: sem.id, day_of_week: dow } }]);
      return true;
    }
    const local: WeekdayRule = { id: newId(), day_of_week: dow, follows_dow: follows };
    commit((s) => ({ ...s, weekdayRules: [...s.weekdayRules.filter((r) => r.day_of_week !== dow), local] }),
      [{
        kind: 'upsert', table: 'weekday_rules', onConflict: 'semester_id,day_of_week',
        row: { semester_id: sem.id, day_of_week: dow, follows_dow: follows },
      }]);
    return true;
  };

  /** One-off: `date` runs `follows`'s timetable. `null` removes the override. */
  const setDateOverride = async (date: string, follows: number | null) => {
    const sem = snapRef.current.semester;
    if (!sem) return false;
    if (!snapRef.current.rulesReady) { setError('Day rules are not set up yet (run the 002 migration).'); return false; }
    if (follows === null) {
      commit((s) => ({ ...s, dateOverrides: s.dateOverrides.filter((o) => o.on_date.slice(0, 10) !== date) }),
        [{ kind: 'delete', table: 'date_overrides', match: { semester_id: sem.id, on_date: date } }]);
      return true;
    }
    const local: DateOverride = { id: newId(), on_date: date, follows_dow: follows };
    commit((s) => ({ ...s, dateOverrides: [...s.dateOverrides.filter((o) => o.on_date.slice(0, 10) !== date), local] }),
      [{
        kind: 'upsert', table: 'date_overrides', onConflict: 'semester_id,on_date',
        row: { semester_id: sem.id, on_date: date, follows_dow: follows },
      }]);
    return true;
  };

  // -------------------------------------------------------------- import
  /** Bulk-adds subjects (matched to existing ones by name) and weekly slots from a parsed timetable. */
  const importTimetable = async ({ subjects: incoming, slots: newSlots, replaceSlots }: ImportInput): Promise<ImportResult | null> => {
    const { semester, subjects, slots } = snapRef.current;
    if (!semester) return null;
    const key = (n: string) => n.trim().toLowerCase();
    const byName = new Map(subjects.map((x) => [key(x.name), x]));
    const ops: NewOp[] = [];

    const created: Subject[] = [];
    for (const x of incoming) {
      if (!x.name.trim() || byName.has(key(x.name))) continue;
      const row: Subject = {
        id: newId(), semester_id: semester.id, name: x.name.trim(), category: x.category,
        min_attendance_pct: 75, fos_buffer_pct: 5, slot_weight: 1,
      };
      byName.set(key(row.name), row);
      created.push(row);
    }
    if (created.length) ops.push({ kind: 'upsert', table: 'subjects', row: created.map((r) => ({ ...r })) });

    const clearSlots = replaceSlots && slots.length > 0;
    if (clearSlots) ops.push({ kind: 'delete', table: 'timetable_slots', match: { semester_id: semester.id } });

    const taken = new Set((replaceSlots ? [] : activeSlots(slots, toISODate(new Date()))).map((x) => `${x.day_of_week}|${x.start_time.slice(0, 5)}`));
    const rows: (TimetableSlot & { semester_id: string })[] = [];
    for (const sl of newSlots) {
      const subj = byName.get(key(sl.subject));
      const k = `${sl.day_of_week}|${sl.start_time}`;
      if (!subj || taken.has(k)) continue;
      taken.add(k);
      rows.push({ id: newId(), semester_id: semester.id, day_of_week: sl.day_of_week, start_time: sl.start_time, subject_id: subj.id });
    }
    if (rows.length) ops.push({ kind: 'upsert', table: 'timetable_slots', row: rows.map((r) => ({ ...r })) });

    commit((s) => ({
      ...s,
      subjects: [...s.subjects, ...created],
      slots: [...(clearSlots ? [] : s.slots), ...rows],
      logs: clearSlots ? s.logs.map((l) => (l.slot_id ? { ...l, slot_id: null } : l)) : s.logs,
      events: clearSlots ? s.events.map((e) => (e.slot_ids.length ? { ...e, slot_ids: [], counts_as_od: false } : e)) : s.events,
    }), ops);
    return { subjectsAdded: created.length, slotsAdded: rows.length, slotsSkipped: newSlots.length - rows.length };
  };

  // ------------------------------------------------------------ semester
  const archiveAndStartNew = async (name: string) => {
    const old = snapRef.current.semester;
    if (!old) return;
    const next: Semester = { id: newId(), name: name.trim() || 'New Semester' };
    commit(
      (s) => ({ ...EMPTY, semester: next, rulesReady: s.rulesReady, eventsReady: s.eventsReady, v4Ready: s.v4Ready }),
      [
        { kind: 'upsert', table: 'semesters', row: { id: next.id, user_id: userId, name: next.name } },
        { kind: 'upsert', table: 'profiles', row: { id: userId, active_semester_id: next.id } },
        { kind: 'update', table: 'semesters', match: { id: old.id }, patch: { is_archived: true } },
      ],
    );
  };

  // -------------------------------------------------------------- restore
  /** Replaces the active semester's contents with a validated backup (fresh ids), offline-safe. */
  const restoreBackup = async (b: BackupData): Promise<boolean> => {
    const { semester, rulesReady, eventsReady, v4Ready } = snapRef.current;
    if (!semester) return false;
    const rows = remapBackup(b, { semesterId: semester.id, userId, newId });
    const ops: NewOp[] = [
      { kind: 'delete', table: 'subjects', match: { semester_id: semester.id } }, // cascades slots + logs
    ];
    if (rulesReady) {
      ops.push({ kind: 'delete', table: 'weekday_rules', match: { semester_id: semester.id } });
      ops.push({ kind: 'delete', table: 'date_overrides', match: { semester_id: semester.id } });
    }
    if (eventsReady) ops.push({ kind: 'delete', table: 'custom_events', match: { semester_id: semester.id } });
    if (v4Ready) ops.push({ kind: 'delete', table: 'holidays', match: { semester_id: semester.id } });
    // without migration 003 the slot_id column does not exist yet, so leave it out
    const logRows = eventsReady ? rows.logs : rows.logs.map(({ slot_id: _slot, ...rest }) => rest);
    // without migration 004 only today's timetable can be kept (versions would clash), without the new columns
    const slotRows = v4Ready ? rows.slots : rows.slots
      .filter((x) => slotActiveOn(x as unknown as TimetableSlot, toISODate(new Date())))
      .map(({ effective_from: _f, effective_to: _t, ...rest }) => rest);
    const eventRows = v4Ready ? rows.events : rows.events.map(({ slot_ids: _s, counts_as_od: _o, ...rest }) => rest);
    const add = (table: string, list: Record<string, unknown>[]) =>
      chunk(list, 500).forEach((part) => ops.push({ kind: 'upsert', table, row: part }));
    add('subjects', rows.subjects);
    add('timetable_slots', slotRows);
    add('attendance_logs', logRows);
    if (eventsReady) add('custom_events', eventRows);
    if (v4Ready) add('holidays', rows.holidays);
    if (rulesReady) { add('weekday_rules', rows.weekdayRules); add('date_overrides', rows.dateOverrides); }
    ops.push({ kind: 'update', table: 'semesters', match: { id: semester.id }, patch: { name: rows.semesterName } });

    commit(() => ({
      semester: { id: semester.id, name: rows.semesterName },
      subjects: rows.subjects as unknown as Subject[],
      slots: slotRows as unknown as TimetableSlot[],
      logs: logRows as unknown as AttendanceLog[],
      events: eventsReady ? (eventRows as unknown as CustomEvent[]) : [],
      eventsReady,
      holidays: v4Ready ? (rows.holidays as unknown as Holiday[]) : [],
      v4Ready,
      weekdayRules: rulesReady ? (rows.weekdayRules as unknown as WeekdayRule[]) : [],
      dateOverrides: rulesReady ? (rows.dateOverrides as unknown as DateOverride[]) : [],
      rulesReady,
    }), ops);
    return true;
  };

  // ------------------------------------------------------------- sign out
  /** Sends what it can first, warns before discarding unsynced changes, then wipes this device's copy. */
  const signOut = async () => {
    if (outboxRef.current.length) await flush();
    if (outboxRef.current.length &&
      !window.confirm(`${outboxRef.current.length} change(s) have not synced yet and will be lost if you sign out. Sign out anyway?`)) {
      return;
    }
    await writeChain.current;
    readyRef.current = false;
    await kvDeleteMany([cacheKey(userId), outboxKey(userId)]);
    const r = await supabase.auth.signOut();
    if (r.error) await supabase.auth.signOut({ scope: 'local' }); // offline: just forget the session here
  };

  // -------------------------------------------------------- delete account
  /** Deletes the signed-in user and all their data on the server, then wipes this device's copy. Returns an error message, or null on success. */
  const deleteAccount = async (): Promise<string | null> => {
    if (!navigator.onLine) return 'You need to be online to delete your account.';
    await writeChain.current;
    const r = await supabase.rpc('delete_my_account');
    if (r.error) {
      return /delete_my_account|PGRST202|schema cache/i.test(`${r.error.code} ${r.error.message}`)
        ? 'Account deletion is not set up yet. Run supabase/migrations/005_delete_account.sql in the Supabase SQL editor.'
        : `Could not delete the account: ${r.error.message}`;
    }
    readyRef.current = false;
    outboxRef.current = []; // anything still queued belongs to the deleted account
    await kvDeleteMany([cacheKey(userId), outboxKey(userId)]);
    await supabase.auth.signOut({ scope: 'local' });
    return null;
  };

  /** Logs for every percentage: your records plus the OD that "counts as OD" events add. */
  const statLogs = useMemo(() => logsWithEventOD(snap.logs, snap.events, snap.slots), [snap.logs, snap.events, snap.slots]);

  return {
    semester: snap.semester, subjects: snap.subjects, slots: snap.slots, logs: snap.logs,
    loading, error, clearError: () => setError(null),
    weekdayRules: snap.weekdayRules, dateOverrides: snap.dateOverrides, rulesReady: snap.rulesReady,
    setWeekdayRule, setDateOverride,
    events: snap.events, eventsReady: snap.eventsReady, replaceSlot, addEvent, updateEvent, setEventStatus, deleteEvents,
    holidays: snap.holidays, v4Ready: snap.v4Ready, addHoliday, updateHoliday, removeHoliday, statLogs,
    addLogs, setStatus, deleteLog, deleteLogs, saveSubject, adjustSubject, deleteSubject, addSlot, updateSlot, removeSlot, importTimetable, archiveAndStartNew, restoreBackup,
    sync: { online, pending, syncing, lastSynced, syncNow: () => sync(true) },
    signOut, deleteAccount,
  };
}
