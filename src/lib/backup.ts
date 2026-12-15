/**
 * backup.ts: save the active semester to a JSON file and read it back.
 * Pure (no I/O). A backup is validated strictly, then re-keyed with fresh ids on restore so it can
 * never collide with rows that already exist (another semester, another account, a second restore).
 */
import type { AttendanceStatus, SubjectCategory } from './attendanceEngine';
import { isEventKind, type EventKind, type EventStatus } from './customEvents';
import { isIsoDate } from './holidays';

export const BACKUP_APP = 'bunksafe-backup';
export const BACKUP_VERSION = 1;

export interface BackupSubject {
  id: string; name: string; category: SubjectCategory;
  min_attendance_pct: number; fos_buffer_pct: number; slot_weight: number;
  /** Only written when true, so backups stay compatible with databases without migration 006. */
  exclude_from_total?: boolean;
  /** Only written when non-zero (migration 007). */
  adj_conducted?: number; adj_attended?: number;
}
export interface BackupSlot {
  id: string; day_of_week: number; start_time: string; subject_id: string;
  /** The timetable version dates (see TimetableSlot). null = unbounded. */
  effective_from: string | null; effective_to: string | null;
}
export interface BackupHoliday { start_date: string; end_date: string; label: string }
export interface BackupLog {
  subject_id: string; date: string; status: AttendanceStatus; is_override: boolean; notes: string | null;
  /** Backup id of the timetable slot this record belongs to (a replaced class), else null. */
  slot_id: string | null;
}
export interface BackupEvent {
  date: string; title: string; kind: EventKind; status: EventStatus;
  /** Backup ids of the timetable slots the event took over. */
  slot_ids: string[]; counts_as_od: boolean; start_time: string | null; notes: string | null;
}
export interface BackupData {
  app: typeof BACKUP_APP;
  version: number;
  exportedAt: string;
  semester: { name: string };
  subjects: BackupSubject[];
  slots: BackupSlot[];
  logs: BackupLog[];
  /** Custom events. Absent in backups made before events existed. */
  events: BackupEvent[];
  /** Date-range holidays. Absent in older backups. */
  holidays: BackupHoliday[];
  weekdayRules: { day_of_week: number; follows_dow: number }[];
  dateOverrides: { on_date: string; follows_dow: number }[];
}

export interface BackupSource {
  semester: { name: string } | null;
  subjects: ReadonlyArray<BackupSubject>;
  slots: ReadonlyArray<{
    id: string; day_of_week: number; start_time: string; subject_id: string;
    effective_from?: string | null; effective_to?: string | null;
  }>;
  logs: ReadonlyArray<{
    subject_id: string; date: string; status: AttendanceStatus; is_override?: boolean; notes?: string | null;
    slot_id?: string | null;
  }>;
  events?: ReadonlyArray<{
    date: string; title: string; kind: EventKind; status: EventStatus;
    slot_ids?: ReadonlyArray<string>; counts_as_od?: boolean; start_time?: string | null; notes?: string | null;
  }>;
  holidays?: ReadonlyArray<{ start_date: string; end_date: string; label: string }>;
  weekdayRules: ReadonlyArray<{ day_of_week: number; follows_dow: number }>;
  dateOverrides: ReadonlyArray<{ on_date: string; follows_dow: number }>;
}

export function buildBackup(s: BackupSource, now: Date = new Date()): BackupData {
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    semester: { name: s.semester?.name ?? 'Semester' },
    subjects: s.subjects.map((x) => ({
      id: x.id, name: x.name, category: x.category,
      min_attendance_pct: Number(x.min_attendance_pct), fos_buffer_pct: Number(x.fos_buffer_pct), slot_weight: Number(x.slot_weight),
      ...(x.exclude_from_total ? { exclude_from_total: true } : {}),
      ...(Number(x.adj_conducted) ? { adj_conducted: Number(x.adj_conducted) } : {}),
      ...(Number(x.adj_attended) ? { adj_attended: Number(x.adj_attended) } : {}),
    })),
    slots: s.slots.map((x) => ({
      id: x.id, day_of_week: x.day_of_week, start_time: x.start_time.slice(0, 5), subject_id: x.subject_id,
      effective_from: x.effective_from ? x.effective_from.slice(0, 10) : null,
      effective_to: x.effective_to ? x.effective_to.slice(0, 10) : null,
    })),
    logs: s.logs.map((l) => ({
      subject_id: l.subject_id, date: l.date.slice(0, 10), status: l.status, is_override: !!l.is_override, notes: l.notes ?? null,
      slot_id: l.slot_id ?? null,
    })),
    events: (s.events ?? []).map((e) => ({
      date: e.date.slice(0, 10), title: e.title, kind: e.kind, status: e.status,
      slot_ids: [...(e.slot_ids ?? [])], counts_as_od: !!e.counts_as_od,
      start_time: e.start_time ? e.start_time.slice(0, 5) : null, notes: e.notes ?? null,
    })),
    holidays: (s.holidays ?? []).map((h) => ({ start_date: h.start_date.slice(0, 10), end_date: h.end_date.slice(0, 10), label: h.label })),
    weekdayRules: s.weekdayRules.map((r) => ({ day_of_week: r.day_of_week, follows_dow: r.follows_dow })),
    dateOverrides: s.dateOverrides.map((o) => ({ on_date: o.on_date.slice(0, 10), follows_dow: o.follows_dow })),
  };
}

export type ParseResult = { ok: true; data: BackupData } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDow = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 6;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d/;
const STATUSES: AttendanceStatus[] = ['present', 'absent', 'cancelled', 'od_pending'];
const pct = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;

/** Validates untrusted file contents. Anything odd is rejected with a readable reason; nothing is guessed. */
export function parseBackup(text: string): ParseResult {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'This file is not valid JSON.' }; }
  if (!isObj(raw) || raw.app !== BACKUP_APP) return { ok: false, error: 'This is not a BunkSafe backup file.' };
  if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION) {
    return { ok: false, error: 'This backup was made by a newer version of BunkSafe. Update the app first.' };
  }
  const name = isObj(raw.semester) && typeof raw.semester.name === 'string' ? raw.semester.name.trim() : '';
  if (!name) return { ok: false, error: 'The backup has no semester name.' };
  const arr = (k: string): unknown[] | null => (Array.isArray(raw[k]) ? (raw[k] as unknown[]) : null);
  const [subs, sls, lgs, wr, dov] = [arr('subjects'), arr('slots'), arr('logs'), arr('weekdayRules'), arr('dateOverrides')];
  if (!subs || !sls || !lgs || !wr || !dov) return { ok: false, error: 'The backup is missing some sections.' };

  const subjects: BackupSubject[] = [];
  const ids = new Set<string>();
  for (const x of subs) {
    if (!isObj(x) || typeof x.id !== 'string' || typeof x.name !== 'string' || !x.name.trim()
      || (x.category !== 'theory' && x.category !== 'practical')
      || !pct(x.min_attendance_pct) || !pct(x.fos_buffer_pct)
      || !Number.isInteger(x.slot_weight) || (x.slot_weight as number) < 1) {
      return { ok: false, error: 'A subject in the backup is invalid.' };
    }
    if (ids.has(x.id)) return { ok: false, error: 'The backup lists the same subject twice.' };
    ids.add(x.id);
    subjects.push({
      id: x.id, name: x.name.trim(), category: x.category,
      min_attendance_pct: x.min_attendance_pct as number, fos_buffer_pct: x.fos_buffer_pct as number, slot_weight: x.slot_weight as number,
      ...(x.exclude_from_total === true ? { exclude_from_total: true } : {}),
      ...(typeof x.adj_conducted === 'number' && x.adj_conducted !== 0 ? { adj_conducted: x.adj_conducted } : {}),
      ...(typeof x.adj_attended === 'number' && x.adj_attended !== 0 ? { adj_attended: x.adj_attended } : {}),
    });
  }

  const slots: BackupSlot[] = [];
  const slotIds = new Set<string>();
  const seenSlot = new Set<string>();
  for (const x of sls) {
    if (!isObj(x) || !isDow(x.day_of_week) || typeof x.start_time !== 'string' || !TIME.test(x.start_time)
      || typeof x.subject_id !== 'string') return { ok: false, error: 'A timetable slot in the backup is invalid.' };
    if (!ids.has(x.subject_id)) continue; // orphan: drop silently, it could never be restored
    const t = x.start_time.slice(0, 5);
    const from = isIsoDate(x.effective_from) ? x.effective_from.slice(0, 10) : null;
    const to = isIsoDate(x.effective_to) ? x.effective_to.slice(0, 10) : null;
    const k = `${x.day_of_week}|${t}|${from ?? ''}`;
    if (seenSlot.has(k)) continue; // one subject per start time per day (per timetable version)
    seenSlot.add(k);
    const slotId = typeof x.id === 'string' ? x.id : k;
    slotIds.add(slotId);
    slots.push({ id: slotId, day_of_week: x.day_of_week, start_time: t, subject_id: x.subject_id, effective_from: from, effective_to: to });
  }

  const logs: BackupLog[] = [];
  for (const x of lgs) {
    if (!isObj(x) || typeof x.subject_id !== 'string' || typeof x.date !== 'string' || !ISO.test(x.date.slice(0, 10))
      || !STATUSES.includes(x.status as AttendanceStatus)) return { ok: false, error: 'An attendance record in the backup is invalid.' };
    if (!ids.has(x.subject_id)) continue;
    logs.push({
      subject_id: x.subject_id, date: x.date.slice(0, 10), status: x.status as AttendanceStatus,
      is_override: x.is_override === true, notes: typeof x.notes === 'string' && x.notes ? x.notes : null,
      slot_id: typeof x.slot_id === 'string' && slotIds.has(x.slot_id) ? x.slot_id : null,
    });
  }

  // Events are optional: backups made before this feature simply have none.
  const holidays: BackupHoliday[] = [];
  if (raw.holidays !== undefined && !Array.isArray(raw.holidays)) return { ok: false, error: 'The holidays in the backup are invalid.' };
  for (const x of (raw.holidays as unknown[] | undefined) ?? []) {
    if (!isObj(x) || !isIsoDate(x.start_date) || !isIsoDate(x.end_date) || x.end_date.slice(0, 10) < x.start_date.slice(0, 10)) {
      return { ok: false, error: 'A holiday in the backup is invalid.' };
    }
    holidays.push({
      start_date: x.start_date.slice(0, 10), end_date: x.end_date.slice(0, 10),
      label: typeof x.label === 'string' ? x.label.slice(0, 80) : '',
    });
  }

  const events: BackupEvent[] = [];
  if (raw.events !== undefined && !Array.isArray(raw.events)) return { ok: false, error: 'The events in the backup are invalid.' };
  for (const x of (raw.events as unknown[] | undefined) ?? []) {
    if (!isObj(x) || typeof x.date !== 'string' || !ISO.test(x.date.slice(0, 10))
      || typeof x.title !== 'string' || !x.title.trim() || !isEventKind(x.kind)
      || (x.status !== 'present' && x.status !== 'absent')) {
      return { ok: false, error: 'An event in the backup is invalid.' };
    }
    // `slot_ids` is current; `slot_id` (a single slot) is what backups from before multi-slot events have
    const rawIds: unknown[] = Array.isArray(x.slot_ids) ? x.slot_ids : typeof x.slot_id === 'string' ? [x.slot_id] : [];
    const evSlots = [...new Set(rawIds.filter((v): v is string => typeof v === 'string' && slotIds.has(v)))];
    events.push({
      date: x.date.slice(0, 10), title: x.title.trim().slice(0, 120), kind: x.kind, status: x.status,
      slot_ids: evSlots, counts_as_od: x.counts_as_od === true && evSlots.length > 0,
      start_time: typeof x.start_time === 'string' && TIME.test(x.start_time) ? x.start_time.slice(0, 5) : null,
      notes: typeof x.notes === 'string' && x.notes ? x.notes : null,
    });
  }

  const weekdayRules: BackupData['weekdayRules'] = [];
  const seenRule = new Set<number>();
  for (const x of wr) {
    if (!isObj(x) || !isDow(x.day_of_week) || !isDow(x.follows_dow)) return { ok: false, error: 'A day rule in the backup is invalid.' };
    if (x.day_of_week === x.follows_dow || seenRule.has(x.day_of_week)) continue;
    seenRule.add(x.day_of_week);
    weekdayRules.push({ day_of_week: x.day_of_week, follows_dow: x.follows_dow });
  }

  const dateOverrides: BackupData['dateOverrides'] = [];
  const seenDate = new Set<string>();
  for (const x of dov) {
    if (!isObj(x) || typeof x.on_date !== 'string' || !ISO.test(x.on_date.slice(0, 10)) || !isDow(x.follows_dow)) {
      return { ok: false, error: 'A date override in the backup is invalid.' };
    }
    const d = x.on_date.slice(0, 10);
    if (seenDate.has(d)) continue;
    seenDate.add(d);
    dateOverrides.push({ on_date: d, follows_dow: x.follows_dow });
  }

  return {
    ok: true,
    data: {
      app: BACKUP_APP, version: raw.version, exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
      semester: { name }, subjects, slots, logs, events, holidays, weekdayRules, dateOverrides,
    },
  };
}

export interface RestoreRows {
  semesterName: string;
  subjects: Record<string, unknown>[];
  slots: Record<string, unknown>[];
  logs: Record<string, unknown>[];
  events: Record<string, unknown>[];
  holidays: Record<string, unknown>[];
  weekdayRules: Record<string, unknown>[];
  dateOverrides: Record<string, unknown>[];
}

/** Gives every restored row a brand-new id inside `semesterId`, rewiring subject references. */
export function remapBackup(
  b: BackupData, ctx: { semesterId: string; userId: string; newId: () => string },
): RestoreRows {
  const map = new Map<string, string>();
  const subjects = b.subjects.map((s) => {
    const id = ctx.newId();
    map.set(s.id, id);
    return {
      id, semester_id: ctx.semesterId, name: s.name, category: s.category,
      min_attendance_pct: s.min_attendance_pct, fos_buffer_pct: s.fos_buffer_pct, slot_weight: s.slot_weight,
      ...(s.exclude_from_total ? { exclude_from_total: true } : {}), // omitted when false so restore works before migration 006
      ...(Number(s.adj_conducted) ? { adj_conducted: Number(s.adj_conducted) } : {}),
      ...(Number(s.adj_attended) ? { adj_attended: Number(s.adj_attended) } : {}),
    };
  });
  const slotMap = new Map<string, string>();
  const slots = b.slots.map((x) => {
    const id = ctx.newId();
    slotMap.set(x.id, id);
    return {
      id, semester_id: ctx.semesterId, day_of_week: x.day_of_week, start_time: x.start_time, subject_id: map.get(x.subject_id)!,
      effective_from: x.effective_from, effective_to: x.effective_to,
    };
  });
  return {
    semesterName: b.semester.name,
    subjects,
    slots,
    logs: b.logs.map((l) => ({
      id: ctx.newId(), user_id: ctx.userId, subject_id: map.get(l.subject_id)!, date: l.date, status: l.status,
      is_override: l.is_override, notes: l.notes, slot_id: l.slot_id ? slotMap.get(l.slot_id) ?? null : null,
    })),
    events: b.events.map((e) => ({
      id: ctx.newId(), semester_id: ctx.semesterId, date: e.date, title: e.title, kind: e.kind, status: e.status,
      slot_ids: e.slot_ids.flatMap((id) => (slotMap.has(id) ? [slotMap.get(id)!] : [])),
      // kept for databases that only have migration 003: the first slot
      slot_id: e.slot_ids.length ? slotMap.get(e.slot_ids[0]) ?? null : null,
      counts_as_od: e.counts_as_od, start_time: e.start_time, notes: e.notes,
    })),
    holidays: b.holidays.map((h) => ({ id: ctx.newId(), semester_id: ctx.semesterId, start_date: h.start_date, end_date: h.end_date, label: h.label })),
    weekdayRules: b.weekdayRules.map((r) => ({ id: ctx.newId(), semester_id: ctx.semesterId, day_of_week: r.day_of_week, follows_dow: r.follows_dow })),
    dateOverrides: b.dateOverrides.map((o) => ({ id: ctx.newId(), semester_id: ctx.semesterId, on_date: o.on_date, follows_dow: o.follows_dow })),
  };
}

export const chunk = <T,>(xs: T[], n = 500): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

/** UUID v4 generated on the device. */
export function uuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
