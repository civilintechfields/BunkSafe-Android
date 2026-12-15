/**
 * leavePlanner.ts: "what happens to my attendance if I miss these days?"
 * Pure. It replays the app's own statistics engine on a copy of your logs with the planned
 * classes added, so the numbers always agree with the Analytics tab.
 */
import {
  calculateSubjectStats, getDailyScheduleWithOverrides, toISODate,
  type AttendanceLog, type SubjectStats,
  adjustmentOf,
} from './attendanceEngine';
import { resolveFollow } from './dayRules';
import { dayOptions, logsWithEventOD } from './customEvents';
import type { SnapshotInput } from './notifyRules';

/** absent = you skip. od = you are on duty and the college approves it (counts as attended). */
export type LeaveMode = 'absent' | 'od';

export interface LeaveRow {
  id: string; name: string;
  /** Classes of this subject that fall inside the leave. */
  missed: number;
  before: SubjectStats; after: SubjectStats;
}
export type Verdict = 'none' | 'safe' | 'caution' | 'danger';
export interface LeavePlan {
  dates: string[];
  classes: number;
  rows: LeaveRow[];
  /** Only subjects that already have data count towards the verdict. */
  verdict: Verdict;
}

const parse = (iso: string) => new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

/** Inclusive list of dates. Returns [] when `to` is before `from`. */
export function expandRange(from: string, to: string, cap = 400): string[] {
  const out: string[] = [];
  const end = parse(to).getTime();
  for (let d = parse(from); d.getTime() <= end && out.length < cap; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    out.push(toISODate(d));
  }
  return out;
}

/** The not-yet-marked, not-cancelled classes on one date, as the logs they would become. */
function plannedLogs(input: SnapshotInput, iso: string, mode: LeaveMode): AttendanceLog[] {
  const f = resolveFollow(iso, input.weekdayRules, input.dateOverrides);
  const sch = getDailyScheduleWithOverrides(iso, input.slots, input.logs, dayOptions(iso, f, input.events, input.holidays));
  return sch.entries
    .filter((e) => e.status === 'unmarked' && !e.isCancelled)
    .map((e) => ({ subject_id: e.subjectId, date: iso, status: mode === 'od' ? 'present' : 'absent' }));
}

const statsOf = (s: SnapshotInput['subjects'][number], logs: ReadonlyArray<AttendanceLog>) =>
  calculateSubjectStats(logs.filter((l) => l.subject_id === s.id), s.min_attendance_pct, s.fos_buffer_pct, { slotWeight: s.slot_weight, ...adjustmentOf(s) });

export function planLeave(input: SnapshotInput, dates: ReadonlyArray<string>, mode: LeaveMode): LeavePlan {
  const days = [...new Set(dates)].sort();
  const extra = days.flatMap((d) => plannedLogs(input, d, mode));
  // OD events count in the percentages (but their slots are not in the schedule, so not in `extra`)
  const base = logsWithEventOD(input.logs, input.events ?? [], input.slots);
  const all = [...base, ...extra];
  const rows: LeaveRow[] = input.subjects.map((s) => ({
    id: s.id, name: s.name,
    missed: extra.filter((l) => l.subject_id === s.id).length,
    before: statsOf(s, base), after: statsOf(s, all),
  }));
  let verdict: Verdict = extra.length ? 'safe' : 'none';
  for (const r of rows) {
    if (!r.missed || !r.before.hasData) continue;
    if (r.after.status === 'CRITICAL') verdict = 'danger';
    else if (r.after.status === 'WARNING_FOS' && verdict !== 'danger') verdict = 'caution';
  }
  return { dates: days, classes: extra.length, rows, verdict };
}

export interface SafeLeave {
  /** Calendar days from the start date up to and including `lastSafe` (0 = even the first day breaks a limit). */
  days: number;
  lastSafe: string | null;
  /** First date on which a subject would drop under its limit. null if none within the search window. */
  firstBreak: string | null;
  classes: number;
  /** Subject that breaks first. */
  breaker: string | null;
}

/**
 * How long can you stay away starting `startIso` before some subject (that has data) falls under its
 * minimum, or under its safety buffer when `keepBuffer` is true.
 */
export function longestSafeLeave(
  input: SnapshotInput, startIso: string, mode: LeaveMode, keepBuffer: boolean, maxDays = 60,
): SafeLeave {
  const extra: AttendanceLog[] = [];
  let lastSafe: string | null = null;
  let classes = 0;
  const base = logsWithEventOD(input.logs, input.events ?? [], input.slots);
  const guarded = input.subjects.filter((s) => statsOf(s, base).hasData);
  for (const iso of expandRange(startIso, toISODate(new Date(parse(startIso).getFullYear(), parse(startIso).getMonth(), parse(startIso).getDate() + maxDays - 1)))) {
    const today = plannedLogs(input, iso, mode);
    if (today.length) {
      const all = [...base, ...extra, ...today];
      for (const s of guarded) {
        if (!today.some((l) => l.subject_id === s.id)) continue; // untouched today: not what breaks
        const st = statsOf(s, all).status;
        if (keepBuffer ? st !== 'SAFE' : st === 'CRITICAL') {
          const n = expandRange(startIso, iso).length - 1;
          return { days: lastSafe ? n : 0, lastSafe, firstBreak: iso, classes, breaker: s.name };
        }
      }
      extra.push(...today);
      classes += today.length;
    }
    lastSafe = iso;
  }
  return { days: expandRange(startIso, lastSafe ?? startIso).length, lastSafe, firstBreak: null, classes, breaker: null };
}
