import { useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowLeftRight, Ban, Briefcase, CalendarCheck, CalendarOff, Check, CheckCheck, ListChecks, Percent, Plus, ShieldCheck, Umbrella, X as XIcon,
} from 'lucide-react';
import {
  calculateOverallStats,
  getDailyScheduleWithOverrides,
  roundPct,
  toISODate,
  type AttendanceStatus,
  type ScheduleEntry,
} from '../lib/attendanceEngine';
import type { Data } from '../hooks/useAttendance';
import { DAY_NAMES, isSwapped, resolveFollow } from '../lib/dayRules';
import { FollowDayModal } from './FollowDay';
import { Modal, PageHero, QuickTips, SectionCard, StatCard, btnGhost, btnPrimary, card, fmt, inputCls } from './ui';

const OPTIONS = [
  { status: 'present', label: 'Present', Icon: Check, on: 'bg-green-600 text-white border-green-600' },
  { status: 'absent', label: 'Absent', Icon: XIcon, on: 'bg-rose-600 text-white border-rose-600' },
  { status: 'cancelled', label: 'Cancelled', Icon: Ban, on: 'bg-slate-600 text-white border-slate-600' },
  { status: 'od_pending', label: 'OD', Icon: Briefcase, on: 'bg-amber-500 text-white border-amber-500' },
] as const satisfies readonly { status: AttendanceStatus; label: string; Icon: unknown; on: string }[];

const ACCENT: Record<string, string> = {
  present: 'before:bg-emerald-500',
  absent: 'before:bg-rose-500',
  cancelled: 'before:bg-slate-400',
  od_pending: 'before:bg-amber-500',
  unmarked: 'before:bg-line',
};

export default function Today({ d, goTo }: { d: Data; goTo: (t: 'analytics' | 'timetable') => void }) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const today = toISODate(new Date());
  const follow = useMemo(() => resolveFollow(today, d.weekdayRules, d.dateOverrides), [today, d.weekdayRules, d.dateOverrides]);
  const swapped = isSwapped(today, follow);
  const schedule = useMemo(
    () => getDailyScheduleWithOverrides(today, d.slots, d.logs,
      follow.follows === null ? {} : { followDayOverrides: { [today]: follow.follows } }),
    [today, d.slots, d.logs, follow.follows],
  );
  const stats = useMemo(
    () => calculateOverallStats(
      d.subjects.map((s) => ({ subject: s, logs: d.logs.filter((l) => l.subject_id === s.id) })),
      false,
    ),
    [d.subjects, d.logs],
  );
  const nameOf = (id: string) => d.subjects.find((s) => s.id === id)?.name ?? 'Unknown subject';
  const unmarked = schedule.entries.filter((e) => e.status === 'unmarked');
  const total = schedule.entries.length;
  const marked = total - unmarked.length;
  const atRisk = stats.perSubject.filter((x) => x.stats.hasData && x.stats.status !== 'SAFE');
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  // headline numbers
  const overall = stats.overall.pooledPercentage;
  const safeBunks = stats.perSubject.reduce(
    (n, x) => (x.stats.hasData && x.stats.status === 'SAFE' && Number.isFinite(x.stats.safeSkipsRemaining) ? n + x.stats.safeSkipsRemaining : n), 0);
  const anyCritical = atRisk.some((x) => x.stats.status === 'CRITICAL');
  const lowestMin = d.subjects.length ? Math.min(...d.subjects.map((x) => x.min_attendance_pct)) : 75;
  const hasAnyData = stats.perSubject.some((x) => x.stats.hasData);

  return (
    <section className="space-y-5">
      <PageHero title="Your Attendance Dashboard" subtitle="Track classes, see how many you can safely skip, and stay above the line." />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Attendance" Icon={Percent}
          value={overall === null ? '—' : `${roundPct(overall, 1)}%`}
          caption={`${stats.overall.subjectCount} subject${stats.overall.subjectCount === 1 ? '' : 's'}`}
          tone={overall === null ? 'neutral' : overall < lowestMin ? 'bad' : atRisk.length ? 'warn' : 'good'} />
        <StatCard label="Safe bunks" Icon={ShieldCheck}
          value={hasAnyData ? String(safeBunks) : '—'}
          caption={hasAnyData ? (safeBunks ? 'across safe subjects' : 'No bunks safe') : 'No data yet'}
          tone={hasAnyData ? (safeBunks ? 'good' : 'warn') : 'neutral'} />
        <StatCard label="Today" Icon={CalendarCheck}
          value={`${marked}/${total}`}
          caption={total === 0 ? 'No classes' : unmarked.length ? `${unmarked.length} to mark` : 'All marked'}
          tone={total > 0 && !unmarked.length ? 'good' : 'neutral'} />
        <StatCard label="Needs attention" Icon={AlertTriangle}
          value={String(atRisk.length)}
          caption={atRisk.length ? 'below target' : hasAnyData ? 'all subjects safe' : 'No data yet'}
          tone={anyCritical ? 'bad' : atRisk.length ? 'warn' : hasAnyData ? 'good' : 'neutral'} />
      </div>

      {atRisk.length > 0 && (
        <button onClick={() => goTo('analytics')}
          className="flex w-full items-start gap-3 rounded-2xl border border-amber-300/60 bg-amber-50 p-3.5 text-left dark:border-amber-500/30 dark:bg-amber-500/10">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="text-sm text-amber-900 dark:text-amber-200">
            <b>{atRisk.length} subject{atRisk.length > 1 ? 's' : ''} need attention</b>
            <span className="block text-xs opacity-80">
              {atRisk.slice(0, 3).map((x) => `${x.subject.name} ${roundPct(x.stats.currentPercentage, 1)}%`).join(' · ')}
              {atRisk.length > 3 && ` · +${atRisk.length - 3} more`}
            </span>
          </span>
        </button>
      )}

      <SectionCard title="Today's classes" Icon={ListChecks}
        right={<span className="text-xs text-muted">{greeting} · {new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</span>}>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {schedule.dayType === 'HOLIDAY' && <span className="rounded-full bg-subtle px-2.5 py-1 text-[11px] font-medium text-muted">Holiday</span>}
            {schedule.dayType === 'EXTRA_WORKING_DAY' && <span className="rounded-full bg-brand-soft px-2.5 py-1 text-[11px] font-medium text-brand">Extra working day</span>}
            <button onClick={() => setPicking(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-subtle px-2.5 py-1 text-[11px] font-medium text-muted transition hover:text-fg active:scale-95">
              <ArrowLeftRight size={12} />
              {swapped ? `Following ${DAY_NAMES[follow.follows!]}'s timetable${follow.source === 'rule' ? ' (weekly)' : ''}` : "Use another day's timetable"}
            </button>
          </div>

          {total > 0 && (
            <>
              <div>
                <div className="mb-1.5 flex justify-between text-xs text-muted"><span>Marked today</span><span className="tabular-nums">{marked}/{total}</span></div>
                <div className="h-2 overflow-hidden rounded-full bg-subtle">
                  <div className="h-full rounded-full bg-brand-solid transition-[width] duration-500" style={{ width: `${(marked / total) * 100}%` }} />
                </div>
              </div>
              <button className={`${btnPrimary} w-full`} disabled={!unmarked.length}
                onClick={() => d.addLogs(unmarked.map((e) => ({ subject_id: e.subjectId, date: today, status: 'present' })))}>
                <CheckCheck size={16} /> Mark all present{unmarked.length ? ` (${unmarked.length})` : ''}
              </button>
            </>
          )}

          {total === 0 && (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-muted">
              <CalendarOff size={32} />
              <p className="text-sm">No classes scheduled today.</p>
              <button className={btnPrimary} onClick={() => setPicking(true)}><ArrowLeftRight size={16} /> Working today? Choose a timetable</button>
              {!d.slots.length && (
                <button className={`${btnGhost} mt-2`} onClick={() => goTo('timetable')}>Set up your timetable</button>
              )}
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-2">
            {schedule.entries.map((e) => (
              <EntryCard key={e.key} entry={e} name={nameOf(e.subjectId)} orig={e.originalSubjectId && nameOf(e.originalSubjectId)}
                skips={stats.perSubject.find((x) => x.subject.id === e.subjectId)?.stats}
                onPick={(s) => d.setStatus(e, today, s)} />
            ))}
          </div>

          <button className={`${btnGhost} w-full border-dashed`} onClick={() => setOpen(true)} disabled={!d.subjects.length}>
            <Plus size={16} /> Add override / extra class
          </button>
          {!d.subjects.length && <p className="text-center text-xs text-muted">Add subjects in the Timetable tab first.</p>}
        </div>
      </SectionCard>

      <QuickTips />

      {picking && <FollowDayModal d={d} date={today} onClose={() => setPicking(false)} />}
      {open && <ExtraModal d={d} today={today} entries={schedule.entries} onClose={() => setOpen(false)} />}
    </section>
  );
}

function EntryCard({ entry, name, orig, skips, onPick }: {
  entry: ScheduleEntry; name: string; orig: string | null;
  skips?: ReturnType<typeof calculateOverallStats>['perSubject'][number]['stats'];
  onPick: (s: AttendanceStatus) => void;
}) {
  return (
    <div className={`rounded-xl border border-line bg-app/60 p-3.5 relative overflow-hidden pl-5 before:absolute before:inset-y-0 before:left-0 before:w-1.5 ${ACCENT[entry.status] ?? ACCENT.unmarked} ${entry.isCancelled ? 'opacity-60' : ''}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold">{name}</p>
          <p className="text-xs text-muted">
            {entry.startTime ?? 'Extra class'}
            {entry.isSwapped && ` · replaces ${orig}`}
            {entry.log?.notes && ` · ${entry.log.notes}`}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {entry.source === 'OVERRIDE' && (
            <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand">Extra</span>
          )}
          {skips?.hasData && skips.status === 'SAFE' && (
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
              {fmt(skips.safeSkipsRemaining)} safe skips
            </span>
          )}
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {OPTIONS.map(({ status, label, Icon, on }) => (
          <button key={status} onClick={() => onPick(status)} aria-pressed={entry.status === status}
            className={`flex flex-col items-center gap-0.5 rounded-xl border px-1 py-2 text-[11px] font-medium transition active:scale-95 ${
              entry.status === status ? on : 'border-line bg-surface text-muted hover:bg-subtle hover:text-fg'
            }`}>
            <Icon size={16} />{label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ExtraModal({ d, today, entries, onClose }: {
  d: Data; today: string; entries: ScheduleEntry[]; onClose: () => void;
}) {
  const [subjectId, setSubjectId] = useState(d.subjects[0]?.id ?? '');
  const [status, setStatus] = useState<AttendanceStatus>('present');
  const [replaceKey, setReplaceKey] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const replaceable = entries.filter((e) => e.source === 'TIMETABLE' && e.status !== 'cancelled');
  const unmarked = entries.filter((e) => e.status === 'unmarked');
  const nameOf = (id: string) => d.subjects.find((s) => s.id === id)?.name ?? '?';
  const label = 'block text-sm font-medium';

  const submit = async () => {
    setBusy(true);
    const rep = entries.find((e) => e.key === replaceKey);
    if (rep) await d.setStatus(rep, today, 'cancelled'); // swapped lecture: cancel the original
    await d.addLogs([{ subject_id: subjectId, date: today, status, is_override: true, notes: notes.trim() || null }]);
    onClose();
  };
  const holiday = async () => {
    setBusy(true);
    await d.addLogs(unmarked.map((e) => ({ subject_id: e.subjectId, date: today, status: 'cancelled' as const })));
    onClose();
  };

  return (
    <Modal title="Add override / extra class" onClose={onClose}>
      <div className="space-y-3">
        <label className={label}>Subject
          <select className={`${inputCls} mt-1`} value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            {d.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className={label}>Status
          <select className={`${inputCls} mt-1`} value={status} onChange={(e) => setStatus(e.target.value as AttendanceStatus)}>
            <option value="present">Present</option>
            <option value="absent">Absent</option>
            <option value="od_pending">OD</option>
          </select>
        </label>
        <label className={label}>Swapped lecture? Cancel original slot
          <select className={`${inputCls} mt-1`} value={replaceKey} onChange={(e) => setReplaceKey(e.target.value)}>
            <option value="">No, just an extra class</option>
            {replaceable.map((e) => <option key={e.key} value={e.key}>{e.startTime} · {nameOf(e.subjectId)}</option>)}
          </select>
        </label>
        <label className={label}>Note (optional)
          <input className={`${inputCls} mt-1`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Saturday working day" />
        </label>
        <button className={`${btnPrimary} w-full`} onClick={submit} disabled={busy || !subjectId}>Add class</button>
        <div className="border-t border-line pt-3">
          <button className={`${btnGhost} w-full`} onClick={holiday} disabled={busy || !unmarked.length}>
            <Umbrella size={16} /> Mark today's unmarked classes as holiday
          </button>
        </div>
      </div>
    </Modal>
  );
}
