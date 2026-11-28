import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type {
  AttendanceLog,
  AttendanceStatus,
  ScheduleEntry,
  SubjectCategory,
  TimetableSlot,
} from '../lib/attendanceEngine';
import type { DateOverride, WeekdayRule } from '../lib/dayRules';

export interface Subject {
  id: string;
  semester_id: string;
  name: string;
  category: SubjectCategory;
  min_attendance_pct: number;
  fos_buffer_pct: number;
  slot_weight: number;
}
export type SubjectInput = Omit<Subject, 'id' | 'semester_id'>;
export interface Semester { id: string; name: string }
export type NewLog = Pick<AttendanceLog, 'subject_id' | 'date' | 'status'> &
  Partial<Pick<AttendanceLog, 'is_override' | 'notes'>>;
export type Data = ReturnType<typeof useAttendance>;
export interface ImportInput {
  subjects: { name: string; category: SubjectCategory }[];
  slots: { day_of_week: number; start_time: string; subject: string }[];
  /** Delete every existing weekly slot first. Subjects and attendance logs are never touched. */
  replaceSlots: boolean;
}
export interface ImportResult { subjectsAdded: number; slotsAdded: number; slotsSkipped: number }

/** Postgres 42P01 / PostgREST PGRST205: the table has not been created yet. */
const isMissingTable = (e: { code?: string; message: string }) =>
  e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache/i.test(e.message);

/** Single data layer: loads the active semester and exposes every mutation. */
export function useAttendance(userId: string) {
  const [semester, setSemester] = useState<Semester | null>(null);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [logs, setLogs] = useState<AttendanceLog[]>([]);
  const [weekdayRules, setWeekdayRules] = useState<WeekdayRule[]>([]);
  const [dateOverrides, setDateOverrides] = useState<DateOverride[]>([]);
  /** false until the day-rules SQL migration has been run (the app works without it). */
  const [rulesReady, setRulesReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** Creates a semester and makes it the active one. Returns its id. */
  const createSemester = useCallback(
    async (name: string) => {
      const { data, error } = await supabase
        .from('semesters').insert({ user_id: userId, name }).select('id').single();
      if (error || !data) { setError(error?.message ?? 'Could not create semester'); return null; }
      const r = await supabase.from('profiles').upsert({ id: userId, active_semester_id: data.id });
      if (r.error) { setError(r.error.message); return null; }
      return data.id as string;
    },
    [userId],
  );

  const load = useCallback(async () => {
    setLoading(true);
    const { data: profile, error: pe } = await supabase
      .from('profiles').select('active_semester_id').eq('id', userId).maybeSingle();
    if (pe) { setError(pe.message); setLoading(false); return; }

    const semId: string | null = profile?.active_semester_id ?? (await createSemester('Semester 1'));
    if (!semId) { setLoading(false); return; }

    const [sem, sub, sl, wr, dov] = await Promise.all([
      supabase.from('semesters').select('id,name').eq('id', semId).single(),
      supabase.from('subjects').select('*').eq('semester_id', semId).order('name'),
      supabase.from('timetable_slots').select('*').eq('semester_id', semId),
      supabase.from('weekday_rules').select('*').eq('semester_id', semId),
      supabase.from('date_overrides').select('*').eq('semester_id', semId),
    ]);
    const err = sem.error ?? sub.error ?? sl.error;
    if (err) { setError(err.message); setLoading(false); return; }

    const subs = (sub.data ?? []).map((s) => ({
      ...s,
      min_attendance_pct: Number(s.min_attendance_pct),
      fos_buffer_pct: Number(s.fos_buffer_pct),
    })) as Subject[];

    let loaded: AttendanceLog[] = [];
    if (subs.length) {
      const r = await supabase.from('attendance_logs').select('*').in('subject_id', subs.map((s) => s.id));
      if (r.error) { setError(r.error.message); setLoading(false); return; }
      loaded = r.data as AttendanceLog[];
    }
    // Day rules are optional: a missing table just turns the feature off instead of breaking the app.
    const ruleErr = wr.error ?? dov.error;
    if (ruleErr && !isMissingTable(ruleErr)) { setError(ruleErr.message); setLoading(false); return; }
    setRulesReady(!ruleErr);
    setWeekdayRules(ruleErr ? [] : (wr.data as WeekdayRule[]));
    setDateOverrides(ruleErr ? [] : (dov.data as DateOverride[]));
    setSemester(sem.data as Semester);
    setSubjects(subs);
    setSlots(sl.data as TimetableSlot[]);
    setLogs(loaded);
    setLoading(false);
  }, [userId, createSemester]);

  useEffect(() => { void load(); }, [load]);

  // ---------------------------------------------------------------- logs
  const addLogs = async (rows: NewLog[]) => {
    if (!rows.length) return true;
    const { data, error } = await supabase
      .from('attendance_logs').insert(rows.map((r) => ({ ...r, user_id: userId }))).select();
    if (error) { setError(error.message); return false; }
    setLogs((p) => [...p, ...(data as AttendanceLog[])]);
    return true;
  };

  /** 1-tap toggle: same status again removes the log (back to "unmarked"). */
  const setStatus = async (entry: ScheduleEntry, date: string, status: AttendanceStatus) => {
    const cur = entry.log;
    if (!cur?.id) { await addLogs([{ subject_id: entry.subjectId, date, status, is_override: false }]); return; }
    if (cur.status === status) {
      const { error } = await supabase.from('attendance_logs').delete().eq('id', cur.id);
      if (error) { setError(error.message); return; }
      setLogs((p) => p.filter((l) => l.id !== cur.id));
    } else {
      const { data, error } = await supabase
        .from('attendance_logs').update({ status }).eq('id', cur.id).select().single();
      if (error) { setError(error.message); return; }
      setLogs((p) => p.map((l) => (l.id === cur.id ? (data as AttendanceLog) : l)));
    }
  };

  // ------------------------------------------------------------ subjects
  const saveSubject = async (id: string | null, input: SubjectInput) => {
    if (!semester) return;
    if (id) {
      const { data, error } = await supabase.from('subjects').update(input).eq('id', id).select().single();
      if (error) { setError(error.message); return; }
      setSubjects((p) => p.map((s) => (s.id === id ? ({ ...s, ...data } as Subject) : s)));
    } else {
      const { data, error } = await supabase
        .from('subjects').insert({ ...input, semester_id: semester.id }).select().single();
      if (error) { setError(error.message); return; }
      setSubjects((p) => [...p, data as Subject]);
    }
  };

  const deleteSubject = async (id: string) => {
    const { error } = await supabase.from('subjects').delete().eq('id', id); // cascades slots + logs
    if (error) { setError(error.message); return; }
    setSubjects((p) => p.filter((s) => s.id !== id));
    setSlots((p) => p.filter((s) => s.subject_id !== id));
    setLogs((p) => p.filter((l) => l.subject_id !== id));
  };

  // --------------------------------------------------------------- slots
  const addSlot = async (day_of_week: number, start_time: string, subject_id: string) => {
    if (!semester) return;
    const { data, error } = await supabase
      .from('timetable_slots').insert({ semester_id: semester.id, day_of_week, start_time, subject_id })
      .select().single();
    if (error) { setError(error.message); return; }
    setSlots((p) => [...p, data as TimetableSlot]);
  };

  const updateSlot = async (id: string, patch: Partial<Pick<TimetableSlot, 'start_time' | 'subject_id'>>) => {
    const { data, error } = await supabase.from('timetable_slots').update(patch).eq('id', id).select().single();
    if (error) { setError(error.message); return; }
    setSlots((p) => p.map((s) => (s.id === id ? (data as TimetableSlot) : s)));
  };

  const removeSlot = async (id: string) => {
    const { error } = await supabase.from('timetable_slots').delete().eq('id', id);
    if (error) { setError(error.message); return; }
    setSlots((p) => p.filter((s) => s.id !== id));
  };

  // ---------------------------------------------------------- day rules
  /** Recurring: every `dow` runs `follows`'s timetable. `null` removes the rule. */
  const setWeekdayRule = async (dow: number, follows: number | null) => {
    if (!semester) return false;
    if (follows === null || follows === dow) {
      const { error } = await supabase.from('weekday_rules').delete().eq('semester_id', semester.id).eq('day_of_week', dow);
      if (error) { setError(error.message); return false; }
      setWeekdayRules((p) => p.filter((r) => r.day_of_week !== dow));
      return true;
    }
    const { data, error } = await supabase.from('weekday_rules')
      .upsert({ semester_id: semester.id, day_of_week: dow, follows_dow: follows }, { onConflict: 'semester_id,day_of_week' })
      .select().single();
    if (error) { setError(error.message); return false; }
    setWeekdayRules((p) => [...p.filter((r) => r.day_of_week !== dow), data as WeekdayRule]);
    return true;
  };

  /** One-off: `date` runs `follows`'s timetable. `null` removes the override. */
  const setDateOverride = async (date: string, follows: number | null) => {
    if (!semester) return false;
    if (follows === null) {
      const { error } = await supabase.from('date_overrides').delete().eq('semester_id', semester.id).eq('on_date', date);
      if (error) { setError(error.message); return false; }
      setDateOverrides((p) => p.filter((o) => o.on_date.slice(0, 10) !== date));
      return true;
    }
    const { data, error } = await supabase.from('date_overrides')
      .upsert({ semester_id: semester.id, on_date: date, follows_dow: follows }, { onConflict: 'semester_id,on_date' })
      .select().single();
    if (error) { setError(error.message); return false; }
    setDateOverrides((p) => [...p.filter((o) => o.on_date.slice(0, 10) !== date), data as DateOverride]);
    return true;
  };

  // -------------------------------------------------------------- import
  /** Bulk-adds subjects (matched to existing ones by name) and weekly slots from a parsed timetable. */
  const importTimetable = async ({ subjects: incoming, slots: newSlots, replaceSlots }: ImportInput): Promise<ImportResult | null> => {
    if (!semester) return null;
    const key = (n: string) => n.trim().toLowerCase();
    const byName = new Map(subjects.map((x) => [key(x.name), x]));

    const toCreate = incoming.filter((x) => x.name.trim() && !byName.has(key(x.name)));
    let created: Subject[] = [];
    if (toCreate.length) {
      const { data, error } = await supabase.from('subjects').insert(
        toCreate.map((x) => ({
          semester_id: semester.id, name: x.name.trim(), category: x.category,
          min_attendance_pct: 75, fos_buffer_pct: 5, slot_weight: 1,
        })),
      ).select();
      if (error) { setError(error.message); return null; }
      created = (data ?? []).map((x) => ({
        ...x, min_attendance_pct: Number(x.min_attendance_pct), fos_buffer_pct: Number(x.fos_buffer_pct),
      })) as Subject[];
      created.forEach((x) => byName.set(key(x.name), x));
      setSubjects((p) => [...p, ...created]);
    }

    if (replaceSlots && slots.length) {
      const { error } = await supabase.from('timetable_slots').delete().eq('semester_id', semester.id);
      if (error) { setError(error.message); return null; }
      setSlots([]);
    }
    const taken = new Set((replaceSlots ? [] : slots).map((x) => `${x.day_of_week}|${x.start_time.slice(0, 5)}`));
    const rows: { semester_id: string; day_of_week: number; start_time: string; subject_id: string }[] = [];
    for (const sl of newSlots) {
      const subj = byName.get(key(sl.subject));
      const k = `${sl.day_of_week}|${sl.start_time}`;
      if (!subj || taken.has(k)) continue;
      taken.add(k);
      rows.push({ semester_id: semester.id, day_of_week: sl.day_of_week, start_time: sl.start_time, subject_id: subj.id });
    }
    if (rows.length) {
      const { data, error } = await supabase.from('timetable_slots').insert(rows).select();
      if (error) { setError(error.message); return null; }
      setSlots((p) => [...p, ...(data as TimetableSlot[])]);
    }
    return { subjectsAdded: created.length, slotsAdded: rows.length, slotsSkipped: newSlots.length - rows.length };
  };

  // ------------------------------------------------------------ semester
  const archiveAndStartNew = async (name: string) => {
    if (!semester) return;
    const { error } = await supabase.from('semesters').update({ is_archived: true }).eq('id', semester.id);
    if (error) { setError(error.message); return; }
    if (await createSemester(name.trim() || 'New Semester')) await load();
  };

  return {
    semester, subjects, slots, logs, loading, error, clearError: () => setError(null),
    weekdayRules, dateOverrides, rulesReady, setWeekdayRule, setDateOverride,
    addLogs, setStatus, saveSubject, deleteSubject, addSlot, updateSlot, removeSlot, importTimetable, archiveAndStartNew,
  };
}
