import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarRange, ChevronLeft, ChevronRight, ListChecks, Plane, Umbrella } from 'lucide-react';
import {
  calculateOverallStats,
  getDailyScheduleWithOverrides,
  roundPct,
  toISODate,
  type AttendanceLog,
  type DailySchedule,
} from '../lib/attendanceEngine';
import type { Data } from '../hooks/useAttendance';
import { WEEK_ORDER, resolveFollow } from '../lib/dayRules';
import { dayOptions, eventsOn, summarizeEvents, type CustomEvent } from '../lib/customEvents';
import { holidayOn } from '../lib/holidays';
import { HolidaysModal } from './Holidays';
import { DayEditor, longDate } from './DayParts';
import LeavePlanner from './LeavePlanner';
import { SectionCard, btnGhost, card } from './ui';

const WEEKDAY_SHORT = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const DOT: Record<string, string> = {
  present: 'bg-emerald-500',
  absent: 'bg-rose-500',
  cancelled: 'bg-slate-400',
  od_pending: 'bg-amber-500',
  unmarked: 'border border-muted/70',
};
const LEGEND: [string, string][] = [
  ['present', 'Present'], ['absent', 'Absent'], ['od_pending', 'OD'], ['cancelled', 'Cancelled'], ['unmarked', 'Unmarked'],
];

const ym = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}`;
const monthLabel = (y: number, m: number, long = false) =>
  new Date(y, m, 1).toLocaleDateString(undefined, long ? { month: 'long', year: 'numeric' } : { month: 'short' });

/**
 * The whole semester as a calendar. Tap any date to see its classes and fix them: change a status,
 * add or delete an extra class, switch the day's timetable, or clear the day.
 */
export default function Register({ d }: { d: Data }) {
  const todayIso = toISODate(new Date());
  const now = new Date();
  const [sel, setSel] = useState(todayIso);
  const [view, setView] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [planning, setPlanning] = useState(false);
  const [holidaysOpen, setHolidaysOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  const stats = useMemo(
    () => calculateOverallStats(d.subjects.map((s) => ({ subject: s, logs: d.statLogs.filter((l) => l.subject_id === s.id) })), false),
    [d.subjects, d.statLogs],
  );

  const logsByDate = useMemo(() => {
    const m = new Map<string, AttendanceLog[]>();
    for (const l of d.logs) {
      const k = l.date.slice(0, 10);
      const a = m.get(k);
      if (a) a.push(l); else m.set(k, [l]);
    }
    return m;
  }, [d.logs]);

  /** Days before the first record are "not started yet", not "forgotten". */
  const startIso = useMemo(() => {
    let min = todayIso;
    for (const k of logsByDate.keys()) if (k < min) min = k;
    for (const e of d.events) if (e.date.slice(0, 10) < min) min = e.date.slice(0, 10);
    return min;
  }, [logsByDate, d.events, todayIso]);

  const scheduleOf = (iso: string): DailySchedule => {
    const f = resolveFollow(iso, d.weekdayRules, d.dateOverrides);
    return getDailyScheduleWithOverrides(iso, d.slots, logsByDate.get(iso) ?? [], dayOptions(iso, f, d.events, d.holidays));
  };

  // ---- the visible month
  const cells = useMemo(() => {
    const first = new Date(view.y, view.m, 1);
    const lead = (first.getDay() + 6) % 7; // Monday first
    const days = new Date(view.y, view.m + 1, 0).getDate();
    const out: (null | { iso: string; day: number; sch: DailySchedule; evs: CustomEvent[]; hol: boolean; needs: boolean })[] = Array(lead).fill(null);
    for (let day = 1; day <= days; day++) {
      const iso = toISODate(new Date(view.y, view.m, day));
      const sch = scheduleOf(iso);
      const needs = iso <= todayIso && iso >= startIso && sch.entries.some((e) => e.status === 'unmarked' && !e.isCancelled);
      out.push({ iso, day, sch, evs: eventsOn(d.events, iso), hol: !!holidayOn(d.holidays, iso), needs });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, d.slots, d.weekdayRules, d.dateOverrides, d.events, d.holidays, logsByDate, startIso, todayIso]);

  const month = useMemo(() => {
    const c = { present: 0, absent: 0, od_pending: 0, cancelled: 0, unmarked: 0 };
    let firstNeeds: string | null = null;
    const evs: CustomEvent[] = [];
    for (const cell of cells) {
      if (!cell) continue;
      evs.push(...cell.evs);
      if (cell.needs && !firstNeeds) firstNeeds = cell.iso;
      for (const e of cell.sch.entries) {
        if (e.status === 'unmarked') { if (cell.needs) c.unmarked++; } else c[e.status]++;
      }
    }
    return { ...c, firstNeeds, events: summarizeEvents(evs) };
  }, [cells]);

  // ---- month chips across the whole semester
  const chips = useMemo(() => {
    const by = new Map<string, { p: number; held: number }>();
    for (const l of d.logs) {
      if (l.status === 'cancelled') continue;
      const k = l.date.slice(0, 7);
      const c = by.get(k) ?? { p: 0, held: 0 };
      c.held++;
      if (l.status === 'present') c.p++;
      by.set(k, c);
    }
    const [sy, sm] = startIso.split('-').map(Number);
    let ey = now.getFullYear(), em = now.getMonth();
    for (const k of by.keys()) {
      const [y, m] = k.split('-').map(Number);
      if (y > ey || (y === ey && m - 1 > em)) { ey = y; em = m - 1; }
    }
    const list: { y: number; m: number; pct: number | null }[] = [];
    for (let y = sy, m = sm - 1; (y < ey || (y === ey && m <= em)) && list.length < 24; m++) {
      if (m > 11) { m = 0; y++; }
      const c = by.get(ym(y, m));
      list.push({ y, m, pct: c && c.held ? (c.p / c.held) * 100 : null });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.logs, startIso]);

  const lowestMin = d.subjects.length ? Math.min(...d.subjects.map((x) => x.min_attendance_pct)) : 75;

  const go = (delta: number) => setView((v) => {
    const t = new Date(v.y, v.m + delta, 1);
    return { y: t.getFullYear(), m: t.getMonth() };
  });
  const pick = (iso: string) => {
    setSel(iso);
    setTimeout(() => panel.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
  };
  useEffect(() => {
    const [y, m] = sel.split('-').map(Number);
    if (y !== view.y || m - 1 !== view.m) setView({ y, m: m - 1 });
    // jump the calendar only when the selection changes from elsewhere
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel]);

  return (
    <section className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Attendance register</h1>
          <p className="text-sm text-muted">Your whole semester by date. Tap a day to mark, change or remove its classes.</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button className={btnGhost} onClick={() => setHolidaysOpen(true)} aria-label="Holidays and breaks" title="Holidays and breaks">
            <Umbrella size={16} /><span className="hidden sm:inline"> Holidays</span>
          </button>
          <button className={btnGhost} onClick={() => setPlanning(true)} disabled={!d.subjects.length}>
            <Plane size={16} /> Plan leave
          </button>
        </div>
      </div>

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" aria-label="Months">
        {chips.map(({ y, m, pct }) => {
          const on = y === view.y && m === view.m;
          return (
            <button key={ym(y, m)} onClick={() => setView({ y, m })} aria-current={on ? 'true' : undefined}
              className={`shrink-0 rounded-xl border px-3 py-1.5 text-left transition active:scale-95 ${on ? 'border-brand-solid bg-brand-soft' : 'border-line bg-surface hover:bg-subtle'}`}>
              <span className="block text-xs font-semibold">{monthLabel(y, m)}{y !== now.getFullYear() ? ` ${String(y).slice(2)}` : ''}</span>
              <span className={`block text-[11px] tabular-nums ${pct === null ? 'text-muted' : pct < lowestMin ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                {pct === null ? '—' : `${roundPct(pct, 0)}%`}
              </span>
            </button>
          );
        })}
      </div>

      <SectionCard title={monthLabel(view.y, view.m, true)} Icon={CalendarRange}
        right={
          <div className="flex items-center gap-1">
            <button className="rounded-lg border border-line bg-surface p-1.5 text-muted hover:text-fg" aria-label="Previous month" onClick={() => go(-1)}><ChevronLeft size={16} /></button>
            <button className="rounded-lg border border-line bg-surface px-2 py-1 text-xs font-medium text-muted hover:text-fg"
              onClick={() => { setView({ y: now.getFullYear(), m: now.getMonth() }); pick(todayIso); }}>Today</button>
            <button className="rounded-lg border border-line bg-surface p-1.5 text-muted hover:text-fg" aria-label="Next month" onClick={() => go(1)}><ChevronRight size={16} /></button>
          </div>
        }>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-muted">
          {WEEK_ORDER.map((dow) => <span key={dow}>{WEEKDAY_SHORT[dow]}</span>)}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {cells.map((c, i) => c === null ? <span key={`b${i}`} /> : (
            <button key={c.iso} onClick={() => pick(c.iso)} aria-label={longDate(c.iso)} aria-pressed={sel === c.iso}
              className={`flex min-h-[3.4rem] flex-col items-center justify-between rounded-xl border p-1 text-xs transition active:scale-95 ${
                sel === c.iso ? 'border-brand-solid ring-2 ring-brand-solid/40' : c.needs ? 'border-amber-400/70 bg-amber-50 dark:bg-amber-500/10' : c.hol ? 'border-sky-300/50 bg-sky-50 dark:bg-sky-500/10' : 'border-line'
              } ${c.iso === todayIso ? 'bg-brand-soft font-bold text-brand' : c.hol ? 'text-muted' : c.iso > todayIso ? 'bg-surface text-muted' : 'bg-surface'}`}>
              <span className="tabular-nums">{c.day}</span>
              <span className="flex flex-wrap justify-center gap-0.5">
                {c.sch.entries.slice(0, 8).map((e) => <i key={e.key} className={`block h-1.5 w-1.5 rounded-full ${DOT[e.status]}`} />)}
                {c.evs.slice(0, 4).map((e) => <i key={e.id} className={`block h-1.5 w-1.5 rounded-[2px] ${DOT[e.status]}`} />)}
              </span>
            </button>
          ))}
        </div>

        <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
          {LEGEND.map(([k, label]) => <li key={k} className="flex items-center gap-1"><i className={`block h-2 w-2 rounded-full ${DOT[k]}`} />{label}</li>)}
          <li className="flex items-center gap-1"><i className="block h-2 w-2 rounded-sm border border-amber-400/70 bg-amber-100" />Needs marking</li>
          <li className="flex items-center gap-1"><i className="block h-2 w-2 rounded-[2px] bg-violet-500" />Square = event</li>
          <li className="flex items-center gap-1"><i className="block h-2 w-2 rounded-sm border border-sky-300/60 bg-sky-100" />Holiday</li>
        </ul>

        <div className={`${card} mt-3 flex flex-wrap items-center justify-between gap-2 !p-3 text-xs`}>
          <span className="text-muted">
            This month: <b className="text-emerald-600 dark:text-emerald-400">{month.present} present</b> ·{' '}
            <b className="text-rose-600 dark:text-rose-400">{month.absent} absent</b> · {month.od_pending} OD · {month.cancelled} cancelled
            {month.unmarked ? <> · <b className="text-amber-600 dark:text-amber-400">{month.unmarked} unmarked</b></> : null}
            {month.events.total ? <> · {month.events.total} event{month.events.total > 1 ? 's' : ''} ({month.events.present} attended)</> : null}
          </span>
          {month.firstNeeds && (
            <button className={`${btnGhost} !px-2.5 !py-1.5 text-xs`} onClick={() => pick(month.firstNeeds!)}>Go to first unmarked day</button>
          )}
        </div>
      </SectionCard>

      <div ref={panel} className="scroll-mt-20">
        <SectionCard title={longDate(sel)} Icon={ListChecks}
          right={sel > todayIso ? <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] text-muted">Upcoming</span> : undefined}>
          <DayEditor key={sel} d={d} date={sel} stats={stats} />
        </SectionCard>
      </div>
      {planning && <LeavePlanner d={d} onClose={() => setPlanning(false)} />}
      {holidaysOpen && <HolidaysModal d={d} onClose={() => setHolidaysOpen(false)} />}
    </section>
  );
}
