/**
 * attendanceEngine.ts
 * ---------------------------------------------------------------------------
 * Pure, dependency-free attendance math for the college attendance tracker.
 * No I/O, no mutation of inputs, no framework imports: safe to use from React,
 * React Native, Node, or a Supabase Edge Function.
 *
 * CONVENTIONS
 *  - Percentages are on a 0-100 scale (75 means 75%).
 *  - Dates are 'YYYY-MM-DD' strings (what Postgres `date` returns).
 *  - day_of_week follows JS / the DB schema: 0 = Sunday ... 6 = Saturday.
 *  - `Infinity` is returned where something can never be achieved (e.g. a 100%
 *    target that is already broken) or has no limit (a 0% threshold). Check
 *    with Number.isFinite() before rendering.
 *
 * MATH SUMMARY (A = attended, T = conducted, p = threshold, w = slot weight)
 *  - Skip k upcoming slots : A / (T + k*w)           >= p
 *      => k = floor((100A - pT) / (p*w))
 *  - Attend k upcoming slots: (A + k*w) / (T + k*w)  >= p
 *      => k = ceil((pT - 100A) / (w*(100 - p)))
 *  All of it is evaluated in cross-multiplied form (100A vs pT) with a tiny
 *  epsilon, so 80% exactly never flips to "79.99999" because of float error.
 */

// ===========================================================================
// TYPES
// ===========================================================================

export type AttendanceStatus = 'present' | 'absent' | 'cancelled' | 'od_pending';
export type SubjectCategory = 'theory' | 'practical';
export type AttendanceFlag = 'SAFE' | 'WARNING_FOS' | 'CRITICAL';

/** Row shape of `attendance_logs` (plus an optional `slot_id`, see getDailyScheduleWithOverrides). */
export interface AttendanceLog {
  id?: string;
  subject_id: string;
  /** 'YYYY-MM-DD' */
  date: string;
  status: AttendanceStatus;
  is_override?: boolean;
  notes?: string | null;
  /**
   * OPTIONAL. Which timetable slot this log answers. Enables exact swap
   * detection. Add with:
   *   alter table attendance_logs add column slot_id uuid
   *     references timetable_slots(id) on delete set null;
   */
  slot_id?: string | null;
}

/** Minimal log shape needed for the statistics functions. */
export type LogStatusInput = Pick<AttendanceLog, 'status'>;

/** Row shape of `timetable_slots`. */
export interface TimetableSlot {
  id: string;
  /** 0 (Sunday) - 6 (Saturday) */
  day_of_week: number;
  /** 'HH:MM' or 'HH:MM:SS' */
  start_time: string;
  subject_id: string;
  /**
   * The timetable can change mid-semester. A slot only applies on dates inside
   * [effective_from, effective_to] (both inclusive, 'YYYY-MM-DD'); null = unbounded on that side.
   * Past days therefore keep the timetable they actually had.
   */
  effective_from?: string | null;
  effective_to?: string | null;
}

/** Does this slot apply on `iso`? */
export function slotActiveOn(slot: Pick<TimetableSlot, 'effective_from' | 'effective_to'>, iso: string): boolean {
  const day = iso.slice(0, 10);
  if (slot.effective_from && day < slot.effective_from.slice(0, 10)) return false;
  if (slot.effective_to && day > slot.effective_to.slice(0, 10)) return false;
  return true;
}

/** The weekly timetable as it was (or will be) on `iso`. */
export function activeSlots<T extends Pick<TimetableSlot, 'effective_from' | 'effective_to'>>(
  slots: ReadonlyArray<T>, iso: string,
): T[] {
  return slots.filter((s) => slotActiveOn(s, iso));
}

/** Subset of the `subjects` row used for statistics. */
export interface SubjectConfig {
  id?: string;
  name?: string;
  category: SubjectCategory;
  min_attendance_pct: number;
  fos_buffer_pct: number;
  /** How many "classes" one logged slot is worth (e.g. 2-hour lab = 2). Default 1. */
  slot_weight?: number;
  /** true = tracked on its own but left out of the theory / practical / combined totals (mentoring, self learning...). Default false. */
  exclude_from_total?: boolean;
  /** Corrections added on top of the daily marks to match the university's table (needs migration 007). Default 0. */
  adj_conducted?: number;
  adj_attended?: number;
}

export interface SubjectStatsOptions {
  /** Count 'od_pending' as attended. Default false (counted as conducted, not attended). */
  includeOD?: boolean;
  /** Classes per logged slot. Default 1. Ignored if not a finite number > 0. */
  slotWeight?: number;
  /** Extra conducted / attended classes added on top of the logs (corrections to match the university). Default 0. */
  adjustConducted?: number;
  adjustAttended?: number;
}

/** The correction options for a subject, so every caller applies them the same way. */
export const adjustmentOf = (s: { adj_conducted?: number; adj_attended?: number }): Pick<SubjectStatsOptions, 'adjustConducted' | 'adjustAttended'> => ({
  adjustConducted: Number(s.adj_conducted) || 0,
  adjustAttended: Number(s.adj_attended) || 0,
});

export interface SubjectStats {
  /** Attended classes (weighted by slotWeight). */
  attended: number;
  /** Conducted classes, cancelled excluded (weighted by slotWeight). */
  totalConducted: number;
  /** false when nothing has been conducted yet; show "-" in the UI instead of 100%. */
  hasData: boolean;
  /** attended / conducted * 100. Equals 100 when nothing has been conducted (see edge cases). */
  currentPercentage: number;
  /** The college minimum, as passed in (clamped to 0-100). */
  minPct: number;
  /** minPct + fosBufferPct, capped at 100. */
  targetWithFoS: number;
  /** Upcoming slots you can skip back-to-back and still be >= targetWithFoS. */
  safeSkipsRemaining: number;
  /** Upcoming slots you can skip back-to-back and still be >= minPct. */
  hardSkipsRemaining: number;
  /** Consecutive slots to attend to reach targetWithFoS (0 if already there). */
  classesNeededForFoS: number;
  /** Consecutive slots to attend to reach minPct (0 if already there). */
  classesNeededForMin: number;
  status: AttendanceFlag;
}

export interface SubjectWithLogs {
  subject: SubjectConfig;
  logs: ReadonlyArray<LogStatusInput>;
}

export interface GroupStats {
  subjectCount: number;
  /** Subjects that have at least one conducted class. */
  subjectsWithData: number;
  attended: number;
  conducted: number;
  /** Total attended / total conducted * 100 (what most colleges report). null if nothing conducted. */
  pooledPercentage: number | null;
  /** Simple mean of each subject's percentage (subjects with no data excluded). null if none. */
  meanPercentage: number | null;
}

export interface OverallStats {
  theory: GroupStats;
  practical: GroupStats;
  overall: GroupStats;
  perSubject: Array<{ subject: SubjectConfig; stats: SubjectStats }>;
}

export type DayType = 'REGULAR' | 'HOLIDAY' | 'EXTRA_WORKING_DAY' | 'NO_CLASSES';

export interface ScheduleEntry {
  /** Stable key for list rendering. */
  key: string;
  /** TIMETABLE = comes from the weekly timetable; OVERRIDE = added by a log only. */
  source: 'TIMETABLE' | 'OVERRIDE';
  slotId: string | null;
  /** 'HH:MM', or null for override-only entries (no known time). */
  startTime: string | null;
  /** The subject that actually took place / is logged. */
  subjectId: string;
  /** The timetable's subject if it was swapped for another one, else null. */
  originalSubjectId: string | null;
  isSwapped: boolean;
  log: AttendanceLog | null;
  /** 'unmarked' = nothing logged yet. */
  status: AttendanceStatus | 'unmarked';
  /** Cancelled by log, or unmarked on a declared holiday. */
  isCancelled: boolean;
  /** true if this entry feeds calculateSubjectStats (logged and not cancelled). */
  countsTowardStats: boolean;
}

export interface DailySchedule {
  date: string;
  /** Weekday whose timetable was used (may differ from the real weekday if overridden). */
  dayOfWeek: number;
  dayType: DayType;
  entries: ScheduleEntry[];
}

export interface ScheduleOptions {
  /** 'YYYY-MM-DD' dates that are holidays. Unmarked slots on these dates become cancelled. */
  holidays?: ReadonlyArray<string>;
  /**
   * 'YYYY-MM-DD' -> weekday (0-6) whose timetable that date follows.
   * e.g. { '2026-11-28': 1 } = "this Saturday runs the Monday timetable".
   */
  followDayOverrides?: Readonly<Record<string, number>>;
  /**
   * Timetable slots that something other than a subject took over on this date (a custom event such
   * as a seminar). They are left out of the schedule completely, so they are never "unmarked".
   */
  skipSlotIds?: ReadonlyArray<string>;
}

// ===========================================================================
// INTERNAL HELPERS
// ===========================================================================

/** Float tolerance for threshold comparisons. */
const EPS = 1e-9;

const clamp = (n: number, lo: number, hi: number): number =>
  Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;

const sanitizeWeight = (w: number | undefined): number =>
  typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : 1;

/** True when A/T*100 >= threshold. Cross-multiplied; vacuously true when T = 0. */
const meetsThreshold = (A: number, T: number, threshold: number): boolean =>
  T === 0 || A * 100 + EPS >= threshold * T;

/** Max consecutive slots skippable while staying >= threshold. */
function maxConsecutiveSkips(A: number, T: number, w: number, threshold: number): number {
  if (threshold <= 0) return Infinity; // 0% threshold: nothing can break it
  const k = Math.floor((A * 100 - threshold * T) / (threshold * w) + EPS);
  return Math.max(0, k); // negative => already below => 0 skips
}

/** Min consecutive slots to attend to reach >= threshold. */
function minConsecutiveAttends(A: number, T: number, w: number, threshold: number): number {
  if (meetsThreshold(A, T, threshold)) return 0;
  if (threshold >= 100) return Infinity; // below 100% can never climb back to 100%
  const k = Math.ceil((threshold * T - A * 100) / (w * (100 - threshold)) - EPS);
  return Math.max(0, k);
}

/** Round to N decimals for display (keeps the engine's raw values unrounded). */
export function roundPct(value: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round((value + Number.EPSILON) * f) / f;
}

// ===========================================================================
// 1. SUBJECT STATS
// ===========================================================================

/**
 * Attendance statistics for ONE subject.
 *
 * Rules:
 *  - 'cancelled' logs are ignored completely (not conducted, not attended).
 *  - 'present' = attended. 'absent' = conducted only.
 *  - 'od_pending' is always conducted; it is attended only if `includeOD` is true.
 *  - targetWithFoS = min(100, minPct + fosBufferPct).
 *  - Every logged slot is worth `slotWeight` classes (default 1).
 *
 * Edge cases:
 *  - 0 classes conducted: currentPercentage = 100 (nothing missed yet),
 *    status = 'SAFE', hasData = false, both "needed" values = 0, both skip
 *    values = 0 (skipping the very first class would put you at 0%).
 *  - Already below a threshold: the matching skips value is 0 and the
 *    matching needed value is > 0.
 *  - Target 100% and already below it: needed = Infinity.
 *  - Threshold 0%: skips = Infinity.
 *  - Out-of-range pct inputs are clamped to 0-100.
 *
 * @example
 * // 18 attended of 20, 75% min, 5% FoS
 * calculateSubjectStats(logs, 75, 5)
 * // => currentPercentage 90, safeSkipsRemaining 2, hardSkipsRemaining 4, status 'SAFE'
 */
export function calculateSubjectStats(
  logs: ReadonlyArray<LogStatusInput>,
  minPct: number,
  fosBufferPct: number,
  options: SubjectStatsOptions = {},
): SubjectStats {
  const includeOD = options.includeOD ?? false;
  const w = sanitizeWeight(options.slotWeight);
  const min = clamp(minPct, 0, 100);
  const target = Math.min(100, min + clamp(fosBufferPct, 0, 100));

  let attendedSlots = 0;
  let conductedSlots = 0;
  for (const log of logs) {
    switch (log.status) {
      case 'present':
        conductedSlots++;
        attendedSlots++;
        break;
      case 'od_pending':
        conductedSlots++;
        if (includeOD) attendedSlots++;
        break;
      case 'absent':
        conductedSlots++;
        break;
      default:
        // 'cancelled' (and any unknown value) is ignored completely.
        break;
    }
  }

  // Corrections never make the totals negative or let attended exceed conducted.
  const adjT = Number.isFinite(options.adjustConducted) ? (options.adjustConducted as number) : 0;
  const adjA = Number.isFinite(options.adjustAttended) ? (options.adjustAttended as number) : 0;
  const T = Math.max(0, conductedSlots * w + adjT);
  const A = clamp(attendedSlots * w + adjA, 0, T);

  const status: AttendanceFlag = meetsThreshold(A, T, target)
    ? 'SAFE'
    : meetsThreshold(A, T, min)
      ? 'WARNING_FOS'
      : 'CRITICAL';

  return {
    attended: A,
    totalConducted: T,
    hasData: T > 0,
    currentPercentage: T === 0 ? 100 : (A / T) * 100,
    minPct: min,
    targetWithFoS: target,
    safeSkipsRemaining: maxConsecutiveSkips(A, T, w, target),
    hardSkipsRemaining: maxConsecutiveSkips(A, T, w, min),
    classesNeededForFoS: minConsecutiveAttends(A, T, w, target),
    classesNeededForMin: minConsecutiveAttends(A, T, w, min),
    status,
  };
}

// ===========================================================================
// 2. OVERALL STATS
// ===========================================================================

/**
 * Theory / practical / combined attendance.
 *
 * For each group two numbers are returned because colleges differ:
 *  - `pooledPercentage`: total attended / total conducted (class-weighted).
 *  - `meanPercentage`:   simple average of the per-subject percentages.
 * Both are `null` when the group has no conducted classes, so the UI can show
 * "-" instead of a misleading 0% or 100%.
 *
 * @param includeOD count 'od_pending' as attended in every subject (default false)
 */
export function calculateOverallStats(
  subjectsWithLogs: ReadonlyArray<SubjectWithLogs>,
  includeOD = false,
): OverallStats {
  const perSubject = subjectsWithLogs.map(({ subject, logs }) => ({
    subject,
    stats: calculateSubjectStats(logs, subject.min_attendance_pct, subject.fos_buffer_pct, {
      includeOD,
      slotWeight: subject.slot_weight,
      ...adjustmentOf(subject),
    }),
  }));

  const summarize = (rows: typeof perSubject): GroupStats => {
    let attended = 0;
    let conducted = 0;
    let pctSum = 0;
    let withData = 0;
    for (const { stats } of rows) {
      attended += stats.attended;
      conducted += stats.totalConducted;
      if (stats.hasData) {
        pctSum += stats.currentPercentage;
        withData++;
      }
    }
    return {
      subjectCount: rows.length,
      subjectsWithData: withData,
      attended,
      conducted,
      pooledPercentage: conducted > 0 ? (attended / conducted) * 100 : null,
      meanPercentage: withData > 0 ? pctSum / withData : null,
    };
  };

  // Excluded subjects keep their own stats in perSubject but do not count towards any total.
  const counted = perSubject.filter((r) => !r.subject.exclude_from_total);
  return {
    theory: summarize(counted.filter((r) => r.subject.category === 'theory')),
    practical: summarize(counted.filter((r) => r.subject.category === 'practical')),
    overall: summarize(counted),
    perSubject,
  };
}

// ===========================================================================
// 3. DAILY SCHEDULE WITH OVERRIDES
// ===========================================================================

/** Date | 'YYYY-MM-DD' -> 'YYYY-MM-DD' (Date objects use LOCAL calendar fields). */
export function toISODate(date: Date | string): string {
  if (typeof date === 'string') {
    const iso = date.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new RangeError(`Invalid date: ${date}`);
    return iso;
  }
  if (Number.isNaN(date.getTime())) throw new RangeError('Invalid Date object');
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Weekday (0 = Sunday) of a 'YYYY-MM-DD' string, timezone-proof. */
function weekdayOf(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

const normalizeTime = (t: string): string => t.slice(0, 5);

/**
 * Merge the weekly timetable with the attendance logs of one date.
 *
 * How each real-world case is represented:
 *  - NORMAL DAY: every timetable slot of that weekday appears; status is the
 *    matching log's status, or 'unmarked' if none exists yet.
 *  - CANCELLED LECTURE: a log with status 'cancelled' -> isCancelled = true.
 *  - HOLIDAY: either every slot has a 'cancelled' log, or the date is in
 *    `options.holidays` (then unmarked slots become cancelled). dayType = 'HOLIDAY'.
 *  - SATURDAY / EXTRA WORKING DAY: a weekday with no timetable that has logs,
 *    or a date in `options.followDayOverrides` (follows another weekday's
 *    timetable). dayType = 'EXTRA_WORKING_DAY'. Leftover logs appear as
 *    source = 'OVERRIDE' entries.
 *  - SWAPPED SUBJECT: if the log carries `slot_id` of a slot but a different
 *    `subject_id`, the entry shows the new subject IN THAT SLOT, with `isSwapped` = true and
 *    `originalSubjectId` set. This is what the app writes when you replace a class.
 *    LEGACY (no slot_id): a 'cancelled' log for the original subject plus a log
 *    (is_override = true) for the substitute; the substitute shows up as an
 *    OVERRIDE entry after the timetable slots.
 *
 * Log -> slot matching, in order: (1) log.slot_id === slot.id,
 * (2) same subject without slot_id, non-override first, (3) same subject
 * without slot_id, override. Each log is used at most once, so a subject
 * that has 2 slots and 3 logs yields 2 matched entries + 1 extra entry.
 * An explicit log always wins over `options.holidays`.
 *
 * Inputs are never mutated. Logs for other dates in `dailyLogs` are ignored.
 *
 * @param date           Date object (local calendar day) or 'YYYY-MM-DD'
 * @param weeklyTimetable all timetable slots of the active semester
 * @param dailyLogs       attendance logs (ideally just for this date)
 */
export function getDailyScheduleWithOverrides(
  date: Date | string,
  weeklyTimetable: ReadonlyArray<TimetableSlot>,
  dailyLogs: ReadonlyArray<AttendanceLog>,
  options: ScheduleOptions = {},
): DailySchedule {
  const iso = toISODate(date);

  const followRaw = options.followDayOverrides?.[iso];
  const followsOtherDay =
    typeof followRaw === 'number' && Number.isInteger(followRaw) && followRaw >= 0 && followRaw <= 6;
  const dayOfWeek = followsOtherDay ? (followRaw as number) : weekdayOf(iso);
  const declaredHoliday = options.holidays?.includes(iso) ?? false;

  const skip = new Set(options.skipSlotIds ?? []);
  const slots = weeklyTimetable
    .filter((s) => s.day_of_week === dayOfWeek && !skip.has(s.id) && slotActiveOn(s, iso))
    .slice()
    .sort(
      (a, b) =>
        normalizeTime(a.start_time).localeCompare(normalizeTime(b.start_time)) ||
        a.id.localeCompare(b.id),
    );

  const logs = dailyLogs.filter((l) => l.date.slice(0, 10) === iso);
  const used: boolean[] = logs.map(() => false);

  const take = (predicate: (l: AttendanceLog) => boolean): AttendanceLog | null => {
    const i = logs.findIndex((l, idx) => !used[idx] && predicate(l));
    if (i === -1) return null;
    used[i] = true;
    return logs[i];
  };

  const buildEntry = (
    base: Pick<ScheduleEntry, 'key' | 'source' | 'slotId' | 'startTime'>,
    subjectId: string,
    originalSubjectId: string | null,
    log: AttendanceLog | null,
  ): ScheduleEntry => ({
    ...base,
    subjectId,
    originalSubjectId: originalSubjectId !== null && originalSubjectId !== subjectId ? originalSubjectId : null,
    isSwapped: originalSubjectId !== null && originalSubjectId !== subjectId,
    log,
    status: log ? log.status : 'unmarked',
    isCancelled: log ? log.status === 'cancelled' : declaredHoliday,
    countsTowardStats: log !== null && log.status !== 'cancelled',
  });

  const entries: ScheduleEntry[] = [];

  // Pass 1: timetable slots (in time order)
  for (const slot of slots) {
    const log =
      take((l) => l.slot_id === slot.id) ??
      take((l) => !l.slot_id && l.subject_id === slot.subject_id && !l.is_override) ??
      take((l) => !l.slot_id && l.subject_id === slot.subject_id);

    entries.push(
      buildEntry(
        {
          key: `slot:${slot.id}`,
          source: 'TIMETABLE',
          slotId: slot.id,
          startTime: normalizeTime(slot.start_time),
        },
        log ? log.subject_id : slot.subject_id,
        slot.subject_id,
        log,
      ),
    );
  }

  // Pass 2: leftover logs = extra classes / substitutes / working-day classes
  logs.forEach((log, idx) => {
    if (used[idx]) return;
    entries.push(
      buildEntry(
        {
          key: `log:${log.id ?? `${log.subject_id}:${idx}`}`,
          source: 'OVERRIDE',
          slotId: null,
          startTime: null,
        },
        log.subject_id,
        null,
        log,
      ),
    );
  });

  // Day type
  let dayType: DayType;
  if (entries.length > 0 && entries.every((e) => e.isCancelled)) {
    dayType = 'HOLIDAY';
  } else if (entries.length === 0) {
    dayType = declaredHoliday ? 'HOLIDAY' : 'NO_CLASSES';
  } else if (followsOtherDay || slots.length === 0) {
    dayType = 'EXTRA_WORKING_DAY';
  } else {
    dayType = 'REGULAR';
  }

  return { date: iso, dayOfWeek, dayType, entries };
}
