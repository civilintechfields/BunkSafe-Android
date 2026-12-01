import { useMemo, useState } from 'react';
import {
  ArrowLeftRight, Ban, Briefcase, CalendarOff, Check, CheckCheck, Eraser, Plus, Trash2, Umbrella, X as XIcon,
} from 'lucide-react';
import {
  calculateOverallStats,
  getDailyScheduleWithOverrides,
  toISODate,
  type AttendanceStatus,
  type ScheduleEntry,
} from '../lib/attendanceEngine';
import type { Data } from '../hooks/useAttendance';
import { DAY_NAMES, isSwapped, resolveFollow } from '../lib/dayRules';
import { FollowDayModal } from './FollowDay';
import { Modal, btnDanger, btnGhost, btnPrimary, fmt, inputCls } from './ui';

export const OPTIONS = [
  { status: 'present', label: 'Present', Icon: Check, on: 'bg-green-600 text-white border-green-600' },
  { status: 'absent', label: 'Absent', Icon: XIcon, on: 'bg-rose-600 text-white border-rose-600' },
  { status: 'cancelled', label: 'Cancelled', Icon: Ban, on: 'bg-slate-600 text-white border-slate-600' },
  { status: 'od_pending', label: 'OD', Icon: Briefcase, on: 'bg-amber-500 text-white border-amber-500' },
] as const satisfies readonly { status: AttendanceStatus; label: string; Icon: unknown; on: string }[];

export const ACCENT: Record<string, string> = {
  present: 'before:bg-emerald-500',
  absent: 'before:bg-rose-500',
  cancelled: 'before:bg-slate-400',
  od_pending: 'before:bg-amber-500',
  unmarked: 'before:bg-line',
};

type OverallStats = ReturnType<typeof calculateOverallStats>;

/** 'YYYY-MM-DD' -> "Friday, 28 November 2026" */
export function longDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function EntryCard({ entry, name, orig, skips, onPick, onDelete }: {
  entry: ScheduleEntry; name: string; orig: string | null;
  skips?: OverallStats['perSubject'][number]['stats'];
  onPick: (s: AttendanceStatus) => void;
  /** Only given for extra classes: removes the entry completely. */
  onDelete?: () => void;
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
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="flex flex-col items-end gap-1">
            {entry.source === 'OVERRIDE' && (
              <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand">Extra</span>
            )}
            {skips?.hasData && skips.status === 'SAFE' && (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                {fmt(skips.safeSkipsRemaining)} safe skips
              </span>
            )}
          </div>
          {onDelete && (
            <button onClick={onDelete} aria-label="Delete this extra class" title="Delete this extra class"
              className="rounded-lg p-2 text-rose-600 transition hover:bg-rose-50 active:scale-90 dark:text-rose-400 dark:hover:bg-rose-500/10">
              <Trash2 size={16} />
            </button>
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

export function ExtraModal({ d, date, entries, onClose }: {
  d: Data; date: string; entries: ScheduleEntry[]; onClose: () => void;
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
    if (rep) await d.setStatus(rep, date, 'cancelled'); // swapped lecture: cancel the original
    await d.addLogs([{ subject_id: subjectId, date, status, is_override: true, notes: notes.trim() || null }]);
    onClose();
  };
  const holiday = async () => {
    setBusy(true);
    await d.addLogs(unmarked.map((e) => ({ subject_id: e.subjectId, date, status: 'cancelled' as const })));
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
            <Umbrella size={16} /> Mark unmarked classes as holiday
          </button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Everything you can do to ONE date: mark / change every class, add an extra class, delete an extra
 * class, pick another weekday's timetable, or wipe the day. Used for today AND for any past date.
 */
export function DayEditor({ d, date, stats, goTo }: {
  d: Data; date: string; stats: OverallStats; goTo?: (t: 'timetable') => void;
}) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const isToday = date === toISODate(new Date());
  const when = isToday ? 'today' : 'this day';

  const follow = useMemo(() => resolveFollow(date, d.weekdayRules, d.dateOverrides), [date, d.weekdayRules, d.dateOverrides]);
  const swapped = isSwapped(date, follow);
  const schedule = useMemo(
    () => getDailyScheduleWithOverrides(date, d.slots, d.logs,
      follow.follows === null ? {} : { followDayOverrides: { [date]: follow.follows } }),
    [date, d.slots, d.logs, follow.follows],
  );
  const nameOf = (id: string) => d.subjects.find((s) => s.id === id)?.name ?? 'Unknown subject';
  const unmarked = schedule.entries.filter((e) => e.status === 'unmarked');
  const total = schedule.entries.length;
  const marked = total - unmarked.length;
  const dayLogIds = d.logs.filter((l) => l.date.slice(0, 10) === date && l.id).map((l) => l.id as string);

  const removeExtra = (e: ScheduleEntry) => {
    const id = e.log?.id;
    if (!id) return;
    const cancelledOriginal = schedule.entries.some((x) => x.source === 'TIMETABLE' && x.status === 'cancelled');
    const msg = `Delete this extra class (${nameOf(e.subjectId)})?` +
      (cancelledOriginal ? '\n\nA lecture you cancelled for a swap stays cancelled. Tap its "Cancelled" button again to bring it back.' : '');
    if (window.confirm(msg)) void d.deleteLog(id);
  };

  const clearDay = () => {
    if (window.confirm(`Remove all ${dayLogIds.length} attendance record${dayLogIds.length > 1 ? 's' : ''} for ${longDate(date)}? Every class that day goes back to "unmarked".`)) {
      void d.deleteLogs(dayLogIds);
    }
  };

  return (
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
            <div className="mb-1.5 flex justify-between text-xs text-muted"><span>Marked {when}</span><span className="tabular-nums">{marked}/{total}</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-subtle">
              <div className="h-full rounded-full bg-brand-solid transition-[width] duration-500" style={{ width: `${(marked / total) * 100}%` }} />
            </div>
          </div>
          <button className={`${btnPrimary} w-full`} disabled={!unmarked.length}
            onClick={() => d.addLogs(unmarked.map((e) => ({ subject_id: e.subjectId, date, status: 'present' })))}>
            <CheckCheck size={16} /> Mark all present{unmarked.length ? ` (${unmarked.length})` : ''}
          </button>
        </>
      )}

      {total === 0 && (
        <div className="flex flex-col items-center gap-2 py-8 text-center text-muted">
          <CalendarOff size={32} />
          <p className="text-sm">No classes scheduled {when}.</p>
          <button className={btnPrimary} onClick={() => setPicking(true)}><ArrowLeftRight size={16} /> Working {when}? Choose a timetable</button>
          {!d.slots.length && goTo && (
            <button className={`${btnGhost} mt-2`} onClick={() => goTo('timetable')}>Set up your timetable</button>
          )}
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {schedule.entries.map((e) => (
          <EntryCard key={e.key} entry={e} name={nameOf(e.subjectId)} orig={e.originalSubjectId && nameOf(e.originalSubjectId)}
            skips={stats.perSubject.find((x) => x.subject.id === e.subjectId)?.stats}
            onPick={(s) => d.setStatus(e, date, s)}
            onDelete={e.source === 'OVERRIDE' && e.log?.id ? () => removeExtra(e) : undefined} />
        ))}
      </div>

      <button className={`${btnGhost} w-full border-dashed`} onClick={() => setOpen(true)} disabled={!d.subjects.length}>
        <Plus size={16} /> Add override / extra class
      </button>
      {!d.subjects.length && <p className="text-center text-xs text-muted">Add subjects in the Timetable tab first.</p>}

      {dayLogIds.length > 0 && (
        <button className={`${btnDanger} w-full`} onClick={clearDay}>
          <Eraser size={16} /> Clear all records for {when}
        </button>
      )}

      {picking && <FollowDayModal d={d} date={date} onClose={() => setPicking(false)} />}
      {open && <ExtraModal d={d} date={date} entries={schedule.entries} onClose={() => setOpen(false)} />}
    </div>
  );
}
