/**
 * exportData.ts: turns the semester into files. Pure (strings in, strings out) so it is unit-tested;
 * the PDF is drawn in pdfReport.ts and delivered by saveFile.ts.
 */
import {
  calculateOverallStats, calculateSubjectStats, getDailyScheduleWithOverrides, slotActiveOn, toISODate,
  type AttendanceLog, type AttendanceStatus, type SubjectCategory, type TimetableSlot,
  adjustmentOf,
} from './attendanceEngine';
import { DAY_NAMES, resolveFollow, type DateOverride, type WeekdayRule } from './dayRules';
import { dayOptions, kindLabel, logsWithEventOD, type CustomEvent } from './customEvents';
import type { Holiday } from './holidays';

export interface ExportSubject {
  id: string; name: string; category: SubjectCategory;
  min_attendance_pct: number; fos_buffer_pct: number; slot_weight: number;
  exclude_from_total?: boolean;
  adj_conducted?: number; adj_attended?: number;
}
export interface ExportInput {
  semesterName: string;
  subjects: ReadonlyArray<ExportSubject>;
  slots: ReadonlyArray<TimetableSlot>;
  logs: ReadonlyArray<AttendanceLog>;
  weekdayRules: ReadonlyArray<WeekdayRule>;
  dateOverrides: ReadonlyArray<DateOverride>;
  /** Custom events (seminar, sports...). They appear in the register; only OD events touch a percentage. */
  events?: ReadonlyArray<CustomEvent>;
  holidays?: ReadonlyArray<Holiday>;
}

export const STATUS_LABEL: Record<AttendanceStatus, string> = {
  present: 'Present', absent: 'Absent', cancelled: 'Cancelled', od_pending: 'OD',
};

/** Safe-for-a-filename version of a title. */
export const slug = (s: string) => s.trim().replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'semester';

// ------------------------------------------------------------------ records
export interface RecordRow {
  date: string; weekday: string; time: string; subject: string; category: string;
  status: string; extra: boolean; notes: string;
}

/** Every logged class and custom event, oldest first, with the slot time it belongs to (or "" for an extra one). */
export function recordRows(input: ExportInput): RecordRow[] {
  const subj = new Map(input.subjects.map((s) => [s.id, s]));
  const events = input.events ?? [];
  const byDate = new Map<string, AttendanceLog[]>();
  for (const l of input.logs) {
    const k = l.date.slice(0, 10);
    const a = byDate.get(k);
    if (a) a.push(l); else byDate.set(k, [l]);
  }
  for (const ev of events) {
    const k = ev.date.slice(0, 10);
    if (!byDate.has(k)) byDate.set(k, []);
  }
  const weekdayOf = (date: string) =>
    DAY_NAMES[new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)).getDay()];
  const rows: RecordRow[] = [];
  for (const date of [...byDate.keys()].sort()) {
    const f = resolveFollow(date, input.weekdayRules, input.dateOverrides);
    const sch = getDailyScheduleWithOverrides(date, input.slots, byDate.get(date)!, dayOptions(date, f, events, input.holidays));
    for (const e of sch.entries) {
      if (!e.log) continue;
      const s = subj.get(e.subjectId);
      rows.push({
        date, weekday: weekdayOf(date),
        time: e.startTime ?? '', subject: s?.name ?? 'Unknown subject', category: s?.category ?? '',
        status: STATUS_LABEL[e.log.status], extra: e.source === 'OVERRIDE', notes: e.log.notes ?? '',
      });
    }
    for (const ev of events) {
      if (ev.date.slice(0, 10) !== date) continue;
      const taken = ev.slot_ids.map((id) => input.slots.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x)
        .sort((a, b) => a.start_time.localeCompare(b.start_time));
      rows.push({
        date, weekday: weekdayOf(date),
        time: (taken.length ? taken[0].start_time : ev.start_time ?? '').slice(0, 5), subject: ev.title,
        category: `Event: ${kindLabel(ev.kind)}${ev.counts_as_od ? ' (OD)' : ''}`,
        status: ev.status === 'present' ? 'Present' : 'Absent',
        extra: !taken.length, notes: ev.notes ?? '',
      });
    }
  }
  return rows;
}

const csvCell = (v: string | number | boolean): string => {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (header: string[], rows: (string | number | boolean)[][]): string =>
  '\uFEFF' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

export function recordsCsv(input: ExportInput): string {
  return toCsv(
    ['Date', 'Day', 'Time', 'Subject', 'Type', 'Status', 'Extra class', 'Notes'],
    recordRows(input).map((r) => [r.date, r.weekday, r.time, r.subject, r.category, r.status, r.extra ? 'Yes' : 'No', r.notes]),
  );
}

// ------------------------------------------------------------------ summary
export interface SummaryRow {
  name: string; category: string; attended: number; conducted: number; pct: number | null;
  min: number; target: number; status: string; safeSkips: number; needed: number;
}

export function summaryRows(input: ExportInput): SummaryRow[] {
  const logs = logsWithEventOD(input.logs, input.events ?? [], input.slots);
  return input.subjects.map((s) => {
    const st = calculateSubjectStats(
      logs.filter((l) => l.subject_id === s.id), s.min_attendance_pct, s.fos_buffer_pct, { slotWeight: s.slot_weight, ...adjustmentOf(s) },
    );
    return {
      name: s.name, category: s.category, attended: st.attended, conducted: st.totalConducted,
      pct: st.hasData ? st.currentPercentage : null, min: st.minPct, target: st.targetWithFoS,
      status: !st.hasData ? 'No data' : st.status === 'SAFE' ? 'Safe' : st.status === 'WARNING_FOS' ? 'Near limit' : 'Below minimum',
      safeSkips: st.safeSkipsRemaining, needed: st.classesNeededForMin,
    };
  });
}

export function overallPct(input: ExportInput): number | null {
  const logs = logsWithEventOD(input.logs, input.events ?? [], input.slots);
  return calculateOverallStats(
    input.subjects.map((s) => ({ subject: s, logs: logs.filter((l) => l.subject_id === s.id) })), false,
  ).overall.pooledPercentage;
}

// ---------------------------------------------------------------------- ics
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const icsLocal = (d: Date) => `${pad(d.getFullYear(), 4)}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const icsUtc = (d: Date) => `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** RFC 5545: lines are folded at 75 octets (never inside a multi-byte character). */
export function foldIcsLine(line: string): string {
  const enc = new TextEncoder();
  let out = '', cur = '', len = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (len + n > 75) { out += `${cur}\r\n `; cur = ''; len = 1; }
    cur += ch; len += n;
  }
  return out + cur;
}

export interface IcsOptions {
  /** Minutes per ONE class; labs worth several classes are multiplied by their slot weight. */
  durationMin: number;
  /** Last day (inclusive) to repeat until, 'YYYY-MM-DD'. null = repeats forever. */
  untilIso: string | null;
  /** First day to start from. Default: today. */
  from?: Date;
  now?: Date;
}

/**
 * Weekly repeating events for the whole timetable. A weekday that "follows" another day's timetable
 * (e.g. every Saturday runs Monday's) gets that day's classes instead of its own. Times are floating,
 * so they show at the same wall-clock time in whichever timezone the calendar is in.
 */
export function timetableIcs(input: ExportInput, o: IcsOptions): string {
  const now = o.now ?? new Date();
  const from = o.from ?? now;
  const subj = new Map(input.subjects.map((s) => [s.id, s]));
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BunkSafe//Timetable//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(`BunkSafe ${input.semesterName}`)}`,
  ];
  const until = o.untilIso ? `;UNTIL=${o.untilIso.replace(/-/g, '')}T235959` : '';
  for (let dow = 0; dow < 7; dow++) {
    const source = input.weekdayRules.find((r) => r.day_of_week === dow)?.follows_dow ?? dow;
    const first = new Date(from.getFullYear(), from.getMonth(), from.getDate() + ((dow - from.getDay() + 7) % 7));
    // only the timetable that applies from the start date (older versions are history)
    for (const sl of input.slots.filter((x) => x.day_of_week === source && slotActiveOn(x, toISODate(from)))) {
      const s = subj.get(sl.subject_id);
      if (!s) continue;
      const [h, m] = sl.start_time.split(':').map(Number);
      const start = new Date(first.getFullYear(), first.getMonth(), first.getDate(), h, m);
      const end = new Date(start.getTime() + o.durationMin * Math.max(1, s.slot_weight) * 60_000);
      lines.push(
        'BEGIN:VEVENT',
        `UID:${sl.id}-${dow}@bunksafe`,
        `DTSTAMP:${icsUtc(now)}`,
        `DTSTART:${icsLocal(start)}`,
        `DTEND:${icsLocal(end)}`,
        `RRULE:FREQ=WEEKLY;BYDAY=${BYDAY[dow]}${until}`,
        `SUMMARY:${icsText(s.name)}`,
        `DESCRIPTION:${icsText(`${s.category === 'practical' ? 'Practical' : 'Theory'} class (BunkSafe)`)}`,
        `CATEGORIES:${icsText(s.category)}`,
        'END:VEVENT',
      );
    }
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
