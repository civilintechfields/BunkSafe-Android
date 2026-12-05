import { useMemo, useState } from 'react';
import {
  ArrowLeftRight, Ban, Briefcase, CalendarDays, CalendarOff, Check, CheckCheck, Coffee, Eraser, Factory, Hourglass,
  Pencil, Plus, Presentation, Trash2, Trophy, Umbrella, Undo2, X as XIcon, type LucideIcon,
} from 'lucide-react';
import {
  activeSlots,
  calculateOverallStats,
  getDailyScheduleWithOverrides,
  toISODate,
  type AttendanceStatus,
  type ScheduleEntry,
} from '../lib/attendanceEngine';
import type { Data } from '../hooks/useAttendance';
import { DAY_NAMES, isSwapped, resolveFollow } from '../lib/dayRules';
import {
  EVENT_KINDS, dayOptions, eventsOn, kindLabel, mergeDayRows,
  type CustomEvent, type EventKind, type EventStatus,
} from '../lib/customEvents';
import { holidayOn } from '../lib/holidays';
import { FollowDayModal } from './FollowDay';
import { HolidaysModal } from './Holidays';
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

export function EntryCard({ entry, name, orig, skips, onPick, onDelete, onRevert, onEdit }: {
  entry: ScheduleEntry; name: string; orig: string | null;
  skips?: OverallStats['perSubject'][number]['stats'];
  onPick: (s: AttendanceStatus) => void;
  /** Only given for extra classes: removes the entry completely. */
  onDelete?: () => void;
  /** Only given for a replaced class: puts the timetable's own subject back in the slot. */
  onRevert?: () => void;
  /** Only given for a replaced class: change its subject, status or note. */
  onEdit?: () => void;
}) {
  return (
    <div className={`rounded-xl border border-line bg-app/60 p-3.5 relative overflow-hidden pl-5 before:absolute before:inset-y-0 before:left-0 before:w-1.5 ${ACCENT[entry.status] ?? ACCENT.unmarked} ${entry.isCancelled ? 'opacity-60' : ''}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-semibold">{name}</p>
          <p className="text-xs text-muted">
            {entry.startTime ?? 'Extra class'}
            {entry.isSwapped && ` · in place of ${orig}`}
            {entry.log?.notes && ` · ${entry.log.notes}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="flex flex-col items-end gap-1">
            {entry.source === 'OVERRIDE' && (
              <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand">Extra</span>
            )}
            {entry.isSwapped && (
              <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-800 dark:bg-violet-500/15 dark:text-violet-300">Replaced</span>
            )}
            {skips?.hasData && skips.status === 'SAFE' && (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                {fmt(skips.safeSkipsRemaining)} safe skips
              </span>
            )}
          </div>
          {onEdit && (
            <button onClick={onEdit} aria-label="Edit this replaced class" title="Edit this replaced class"
              className="rounded-lg p-2 text-muted transition hover:bg-subtle hover:text-fg active:scale-90">
              <Pencil size={16} />
            </button>
          )}
          {onRevert && (
            <button onClick={onRevert} aria-label={`Undo replacement, put ${orig ?? 'the original class'} back`} title={`Put ${orig ?? 'the original class'} back`}
              className="rounded-lg p-2 text-muted transition hover:bg-subtle hover:text-fg active:scale-90">
              <Undo2 size={16} />
            </button>
          )}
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

export const KIND_ICON: Record<EventKind, LucideIcon> = {
  visit: Factory, sports: Trophy, free: Hourglass, break: Coffee, seminar: Presentation, other: CalendarDays,
};

/** A custom event (seminar, sports, industrial visit...). Present / Absent; only "counts as OD" events touch a percentage. */
export function EventCard({ event, time, replaces, onStatus, onEdit, onDelete }: {
  event: CustomEvent; time: string | null; replaces: string[];
  onStatus: (s: EventStatus) => void; onEdit: () => void; onDelete: () => void;
}) {
  const Icon = KIND_ICON[event.kind] ?? CalendarDays;
  return (
    <div className={`rounded-xl border border-line bg-app/60 p-3.5 relative overflow-hidden pl-5 before:absolute before:inset-y-0 before:left-0 before:w-1.5 ${ACCENT[event.status]}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"><Icon size={18} /></span>
          <div className="min-w-0">
            <p className="truncate font-semibold">{event.title}</p>
            <p className="text-xs text-muted">
              {kindLabel(event.kind)}
              {time && ` · ${time}`}
              {replaces.length > 0 && ` · in place of ${replaces.join(', ')}`}
              {event.notes && ` · ${event.notes}`}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-800 dark:bg-violet-500/15 dark:text-violet-300">Event</span>
          {event.counts_as_od && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">OD</span>
          )}
          <button onClick={onEdit} aria-label="Edit this event" title="Edit this event"
            className="rounded-lg p-2 text-muted transition hover:bg-subtle hover:text-fg active:scale-90">
            <Pencil size={16} />
          </button>
          <button onClick={onDelete} aria-label="Delete this event" title="Delete this event"
            className="rounded-lg p-2 text-rose-600 transition hover:bg-rose-50 active:scale-90 dark:text-rose-400 dark:hover:bg-rose-500/10">
            <Trash2 size={16} />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {OPTIONS.filter((o) => o.status === 'present' || o.status === 'absent').map(({ status, label, Icon: I, on }) => (
          <button key={status} onClick={() => onStatus(status as EventStatus)} aria-pressed={event.status === status}
            className={`flex items-center justify-center gap-1.5 rounded-xl border px-1 py-2 text-xs font-medium transition active:scale-95 ${
              event.status === status ? on : 'border-line bg-surface text-muted hover:bg-subtle hover:text-fg'
            }`}>
            <I size={16} />{label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-muted">
        {event.counts_as_od
          ? 'The classes it replaced count as OD while you are marked Present.'
          : 'Not counted in your attendance percentage.'}
      </p>
    </div>
  );
}

/** What the "Add to this day" dialog is editing. Omit it to add something new. */
export type ModalEdit = { event: CustomEvent } | { entry: ScheduleEntry };

export function ExtraModal({ d, date, dayOfWeek, entries, edit, onHoliday, onClose }: {
  d: Data; date: string; dayOfWeek: number; entries: ScheduleEntry[]; edit?: ModalEdit;
  /** Opens the holiday dialog (add mode only). */
  onHoliday?: () => void; onClose: () => void;
}) {
  const editEvent = edit && 'event' in edit ? edit.event : null;
  const editEntry = edit && 'entry' in edit ? edit.entry : null;
  const [mode, setMode] = useState<'class' | 'event'>(editEvent ? 'event' : 'class');
  const [subjectId, setSubjectId] = useState(editEntry?.subjectId ?? d.subjects[0]?.id ?? '');
  const [status, setStatus] = useState<AttendanceStatus>(
    editEntry && (editEntry.status === 'absent' || editEntry.status === 'od_pending') ? editEntry.status : 'present',
  );
  const [targetKey, setTargetKey] = useState(editEntry?.key ?? '');
  const [notes, setNotes] = useState(editEntry?.log?.notes ?? editEvent?.notes ?? '');
  const [kind, setKind] = useState<EventKind>(editEvent?.kind ?? 'seminar');
  const [title, setTitle] = useState(editEvent?.title ?? '');
  const [evStatus, setEvStatus] = useState<EventStatus>(editEvent?.status ?? 'present');
  const [time, setTime] = useState(editEvent?.start_time ?? '');
  const [picked, setPicked] = useState<string[]>(editEvent?.slot_ids ?? []);
  const [od, setOd] = useState(editEvent?.counts_as_od ?? false);
  const [busy, setBusy] = useState(false);

  const slotRows = entries.filter((e) => e.source === 'TIMETABLE' && e.slotId);
  const unmarked = entries.filter((e) => e.status === 'unmarked');
  const nameOf = (id: string) => d.subjects.find((s) => s.id === id)?.name ?? '?';
  const target = slotRows.find((e) => e.key === targetKey);
  const ready = d.eventsReady;
  const multi = d.v4Ready; // several slots + OD need migration 004
  const label = 'block text-sm font-medium';

  /** "09:00 · Maths", plus what is currently recorded for that slot. */
  const slotLabel = (e: ScheduleEntry) => {
    const base = `${e.startTime} · ${nameOf(e.originalSubjectId ?? e.subjectId)}`;
    if (e.isSwapped) return `${base} (now ${nameOf(e.subjectId)})`;
    if (e.status === 'unmarked') return base;
    return `${base} (marked ${e.status === 'od_pending' ? 'OD' : e.status})`;
  };

  // Slots an event can take: this day's timetable, minus the ones another event already has.
  const daySlots = activeSlots(d.slots, date).filter((s) => s.day_of_week === dayOfWeek)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
  const takenElsewhere = new Set(eventsOn(d.events, date).filter((e) => e.id !== editEvent?.id).flatMap((e) => e.slot_ids));
  const hhmm = (t: string) => t.slice(0, 5);
  const selectable = daySlots.filter((s) => !takenElsewhere.has(s.id));
  const togglePick = (id: string) => setPicked((p) => {
    if (p.includes(id)) return p.filter((x) => x !== id);
    return multi ? [...p, id] : [id];
  });
  // records that exist for slots this event is about to take over: they would still count otherwise
  const clobbered = picked
    .filter((id) => !editEvent?.slot_ids.includes(id))
    .map((id) => entries.find((e) => e.slotId === id))
    .filter((e): e is ScheduleEntry => !!e?.log?.id);

  const saveClass = async () => {
    setBusy(true);
    const note = notes.trim() || null;
    const slot = editEntry ?? target;
    if (slot) await d.replaceSlot(slot, date, subjectId, status, note);
    else await d.addLogs([{ subject_id: subjectId, date, status, is_override: true, notes: note }]);
    onClose();
  };

  const saveEvent = async () => {
    setBusy(true);
    for (const e of clobbered) await d.deleteLog(e.log!.id as string);
    const fields = {
      date, kind, status: evStatus, title: title.trim() || kindLabel(kind),
      slot_ids: picked, counts_as_od: multi && od && picked.length > 0,
      start_time: picked.length ? null : time || null, notes: notes.trim() || null,
    };
    if (editEvent) await d.updateEvent(editEvent.id, fields);
    else await d.addEvent(fields);
    onClose();
  };

  const holiday = async () => {
    setBusy(true);
    await d.addLogs(unmarked.map((e) => ({ subject_id: e.subjectId, date, status: 'cancelled' as const })));
    onClose();
  };

  const title0 = editEvent ? 'Edit event' : editEntry ? 'Edit replaced class' : 'Add to this day';

  return (
    <Modal title={title0} onClose={onClose}>
      <div className="space-y-3">
        {!edit && (
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-subtle p-1 text-sm font-medium" role="tablist">
            {([['class', 'Class / swap'], ['event', 'Event']] as const).map(([k, text]) => (
              <button key={k} role="tab" aria-selected={mode === k} onClick={() => setMode(k)}
                className={`rounded-lg py-2 transition ${mode === k ? 'bg-surface text-fg shadow-sm' : 'text-muted hover:text-fg'}`}>{text}</button>
            ))}
          </div>
        )}

        {!ready && (
          <p className="rounded-xl border border-amber-300/60 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            Replacing a class and adding events need a one-time database update. Run
            {' '}<b>supabase/migrations/003_replace_and_events.sql</b> in the Supabase SQL editor, then reload.
          </p>
        )}
        {ready && !d.v4Ready && mode === 'event' && (
          <p className="rounded-xl border border-amber-300/60 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            Taking several classes at once and counting an event as OD need
            {' '}<b>supabase/migrations/004_versions_holidays_od.sql</b>. Until you run it, an event can take one class.
          </p>
        )}

        {mode === 'class' ? (
          <>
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
            {editEntry ? (
              <p className="text-xs text-muted">
                In the {editEntry.startTime} slot, in place of {nameOf(editEntry.originalSubjectId ?? editEntry.subjectId)}.
              </p>
            ) : (
              <label className={label}>Takes the place of
                <select className={`${inputCls} mt-1`} value={targetKey} onChange={(e) => setTargetKey(e.target.value)} disabled={!ready}>
                  <option value="">Nothing, it is an extra class</option>
                  {slotRows.map((e) => <option key={e.key} value={e.key}>{slotLabel(e)}</option>)}
                </select>
              </label>
            )}
            {target && (
              <p className="text-xs text-muted">
                {nameOf(subjectId)} will be counted in this slot instead of {nameOf(target.originalSubjectId ?? target.subjectId)}.
                The original is not cancelled and gets no record.
              </p>
            )}
            <label className={label}>Note (optional)
              <input className={`${inputCls} mt-1`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Sir was on leave" />
            </label>
            <button className={`${btnPrimary} w-full`} onClick={saveClass} disabled={busy || !subjectId}>
              {editEntry ? 'Save changes' : target ? 'Replace class' : 'Add class'}
            </button>
          </>
        ) : (
          <>
            <div>
              <span className={label}>What was it?</span>
              <div className="mt-1 grid grid-cols-3 gap-2">
                {EVENT_KINDS.map(({ kind: k, label: text }) => {
                  const Icon = KIND_ICON[k];
                  return (
                    <button key={k} onClick={() => setKind(k)} aria-pressed={kind === k}
                      className={`flex flex-col items-center gap-1 rounded-xl border px-1 py-2.5 text-[11px] font-medium transition active:scale-95 ${
                        kind === k ? 'border-violet-600 bg-violet-600 text-white' : 'border-line bg-surface text-muted hover:bg-subtle hover:text-fg'
                      }`}>
                      <Icon size={18} />{text}
                    </button>
                  );
                })}
              </div>
            </div>
            <label className={label}>Name {kind === 'other' ? '' : '(optional)'}
              <input className={`${inputCls} mt-1`} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)}
                placeholder={kind === 'other' ? 'e.g. Blood donation camp' : `${kindLabel(kind)}, or add details like "Tata Steel plant"`} />
            </label>
            <div>
              <span className={label}>Were you there?</span>
              <div className="mt-1 grid grid-cols-2 gap-2">
                {(['present', 'absent'] as const).map((st) => (
                  <button key={st} onClick={() => setEvStatus(st)} aria-pressed={evStatus === st}
                    className={`rounded-xl border px-2 py-2.5 text-sm font-medium transition active:scale-95 ${
                      evStatus === st
                        ? st === 'present' ? 'border-green-600 bg-green-600 text-white' : 'border-rose-600 bg-rose-600 text-white'
                        : 'border-line bg-surface text-muted hover:bg-subtle hover:text-fg'
                    }`}>{st === 'present' ? 'Present' : 'Absent'}</button>
                ))}
              </div>
            </div>

            <fieldset disabled={!ready}>
              <div className="flex items-center justify-between">
                <legend className={label}>Took the place of</legend>
                {multi && selectable.length > 1 && (
                  <button type="button" className="text-xs font-medium text-brand hover:underline"
                    onClick={() => setPicked(picked.length === selectable.length ? [] : selectable.map((s) => s.id))}>
                    {picked.length === selectable.length ? 'Clear' : 'Whole day'}
                  </button>
                )}
              </div>
              {daySlots.length === 0 ? (
                <p className="mt-1 text-xs text-muted">No timetable classes on this day, so it is an extra item.</p>
              ) : (
                <div className="mt-1 space-y-1">
                  {daySlots.map((s) => {
                    const taken = takenElsewhere.has(s.id);
                    const entry = entries.find((e) => e.slotId === s.id);
                    const sub = nameOf(entry?.originalSubjectId ?? s.subject_id);
                    const note = taken ? ' (another event has it)'
                      : entry?.isSwapped ? ` (now ${nameOf(entry.subjectId)})`
                      : entry && entry.status !== 'unmarked' ? ` (marked ${entry.status === 'od_pending' ? 'OD' : entry.status})` : '';
                    return (
                      <label key={s.id} className={`flex items-center gap-2.5 rounded-xl border border-line px-3 py-2 text-sm ${taken ? 'opacity-50' : 'cursor-pointer hover:bg-subtle'}`}>
                        <input type={multi ? 'checkbox' : 'radio'} name="slot" className="accent-violet-600"
                          checked={picked.includes(s.id)} disabled={taken} onChange={() => togglePick(s.id)} />
                        <span className="tabular-nums text-muted">{hhmm(s.start_time)}</span>
                        <span className="font-medium">{sub}</span>
                        <span className="text-xs text-muted">{note}</span>
                      </label>
                    );
                  })}
                  {!multi && picked.length > 0 && (
                    <button type="button" className="text-xs text-muted hover:underline" onClick={() => setPicked([])}>Not replacing a class</button>
                  )}
                </div>
              )}
            </fieldset>
            {clobbered.length > 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Already marked, and removed from your attendance: {clobbered.map((e) => nameOf(e.subjectId)).join(', ')}.
              </p>
            )}
            {picked.length > 0 && multi && (
              <label className="flex items-start gap-2.5 rounded-xl border border-line bg-app/60 p-3 text-sm">
                <input type="checkbox" className="mt-0.5 accent-amber-500" checked={od} onChange={(e) => setOd(e.target.checked)} />
                <span>
                  <span className="font-medium">Counts as OD</span>
                  <span className="mt-0.5 block text-xs text-muted">
                    Those classes become OD (on duty) for their subjects while you are marked Present. They follow your
                    "count OD as attended" setting in Analytics.
                  </span>
                </span>
              </label>
            )}
            {picked.length === 0 && (
              <label className={label}>Time (optional)
                <input type="time" className={`${inputCls} mt-1`} value={time} onChange={(e) => setTime(e.target.value)} />
              </label>
            )}
            <label className={label}>Note (optional)
              <input className={`${inputCls} mt-1`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Bus left at 8:00" />
            </label>
            <button className={`${btnPrimary} w-full`} onClick={saveEvent}
              disabled={busy || !ready || (kind === 'other' && !title.trim())}>
              {editEvent ? 'Save changes' : 'Add event'}
            </button>
            {!(od && picked.length) && (
              <p className="text-center text-[11px] text-muted">An event is only a record. It never changes a subject's percentage unless it counts as OD.</p>
            )}
          </>
        )}

        {!edit && (
          <div className="border-t border-line pt-3">
            {d.v4Ready && onHoliday ? (
              <button className={`${btnGhost} w-full`} onClick={onHoliday} disabled={busy}>
                <Umbrella size={16} /> Holiday or break (one day or a range)
              </button>
            ) : (
              <button className={`${btnGhost} w-full`} onClick={holiday} disabled={busy || !unmarked.length}>
                <Umbrella size={16} /> Mark unmarked classes as holiday
              </button>
            )}
          </div>
        )}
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
  const [modal, setModal] = useState<null | { edit?: ModalEdit }>(null);
  const [picking, setPicking] = useState(false);
  const [holidaysOpen, setHolidaysOpen] = useState(false);
  const isToday = date === toISODate(new Date());
  const when = isToday ? 'today' : 'this day';

  const follow = useMemo(() => resolveFollow(date, d.weekdayRules, d.dateOverrides), [date, d.weekdayRules, d.dateOverrides]);
  const swapped = isSwapped(date, follow);
  const schedule = useMemo(
    () => getDailyScheduleWithOverrides(date, d.slots, d.logs, dayOptions(date, follow, d.events, d.holidays)),
    [date, d.slots, d.logs, follow, d.events, d.holidays],
  );
  const holiday = holidayOn(d.holidays, date);
  const rows = useMemo(() => mergeDayRows(schedule, d.events, d.slots), [schedule, d.events, d.slots]);
  const nameOf = (id: string) => d.subjects.find((s) => s.id === id)?.name ?? 'Unknown subject';
  // on a holiday the classes you did not mark are skipped, not "unmarked"
  const unmarked = schedule.entries.filter((e) => e.status === 'unmarked' && !e.isCancelled);
  const total = schedule.entries.filter((e) => !(e.status === 'unmarked' && e.isCancelled)).length;
  const marked = total - unmarked.length;
  const dayLogIds = d.logs.filter((l) => l.date.slice(0, 10) === date && l.id).map((l) => l.id as string);
  const dayEventIds = eventsOn(d.events, date).map((e) => e.id);
  const recordCount = dayLogIds.length + dayEventIds.length;

  const removeExtra = (e: ScheduleEntry) => {
    const id = e.log?.id;
    if (!id) return;
    const cancelledOriginal = schedule.entries.some((x) => x.source === 'TIMETABLE' && x.status === 'cancelled');
    const msg = `Delete this extra class (${nameOf(e.subjectId)})?` +
      (cancelledOriginal ? '\n\nA lecture you cancelled for a swap stays cancelled. Tap its "Cancelled" button again to bring it back.' : '');
    if (window.confirm(msg)) void d.deleteLog(id);
  };

  const revertSwap = (e: ScheduleEntry) => {
    const id = e.log?.id;
    if (!id) return;
    if (window.confirm(`Put ${nameOf(e.originalSubjectId ?? e.subjectId)} back in this slot?\n\nThe ${nameOf(e.subjectId)} record for it is removed and the slot goes back to "unmarked".`)) {
      void d.deleteLog(id);
    }
  };

  const removeEvent = (ev: CustomEvent) => {
    if (window.confirm(`Delete the event "${ev.title}"?` + (ev.slot_ids.length ? '\n\nThe class slot' + (ev.slot_ids.length > 1 ? 's' : '') + ' it took over come' + (ev.slot_ids.length > 1 ? '' : 's') + ' back, unmarked.' : ''))) {
      void d.deleteEvents([ev.id]);
    }
  };

  const clearDay = () => {
    if (window.confirm(`Remove all ${recordCount} record${recordCount > 1 ? 's' : ''} (classes and events) for ${longDate(date)}? Every class that day goes back to "unmarked".`)) {
      if (dayLogIds.length) void d.deleteLogs(dayLogIds);
      if (dayEventIds.length) void d.deleteEvents(dayEventIds);
    }
  };

  return (
    <div className="space-y-4">
      {holiday && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-300/50 bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
          <span className="flex min-w-0 items-center gap-2"><Umbrella size={16} className="shrink-0" /><span className="truncate"><b>{holiday.label || 'Holiday'}</b>. Classes you have not marked are skipped.</span></span>
          <button className="shrink-0 text-xs font-medium underline" onClick={() => setHolidaysOpen(true)}>Edit</button>
        </div>
      )}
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

      {rows.length === 0 && (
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
        {rows.map((r) => r.type === 'event' ? (
          <EventCard key={r.key} event={r.event} time={r.time} replaces={r.replacesSubjectIds.map(nameOf)}
            onStatus={(s) => d.setEventStatus(r.event.id, s)} onEdit={() => setModal({ edit: { event: r.event } })} onDelete={() => removeEvent(r.event)} />
        ) : (
          <EntryCard key={r.key} entry={r.entry} name={nameOf(r.entry.subjectId)} orig={r.entry.originalSubjectId && nameOf(r.entry.originalSubjectId)}
            skips={stats.perSubject.find((x) => x.subject.id === r.entry.subjectId)?.stats}
            onPick={(s) => d.setStatus(r.entry, date, s)}
            onDelete={r.entry.source === 'OVERRIDE' && r.entry.log?.id ? () => removeExtra(r.entry) : undefined}
            onRevert={r.entry.isSwapped && r.entry.log?.id ? () => revertSwap(r.entry) : undefined}
            onEdit={r.entry.isSwapped && r.entry.log?.id ? () => setModal({ edit: { entry: r.entry } }) : undefined} />
        ))}
      </div>

      <button className={`${btnGhost} w-full border-dashed`} onClick={() => setModal({})} disabled={!d.subjects.length}>
        <Plus size={16} /> Add extra class, swap or event
      </button>
      {!d.subjects.length && <p className="text-center text-xs text-muted">Add subjects in the Timetable tab first.</p>}

      {recordCount > 0 && (
        <button className={`${btnDanger} w-full`} onClick={clearDay}>
          <Eraser size={16} /> Clear all records for {when}
        </button>
      )}

      {picking && <FollowDayModal d={d} date={date} onClose={() => setPicking(false)} />}
      {modal && (
        <ExtraModal d={d} date={date} dayOfWeek={schedule.dayOfWeek} entries={schedule.entries} edit={modal.edit}
          onHoliday={() => { setModal(null); setHolidaysOpen(true); }} onClose={() => setModal(null)} />
      )}
      {holidaysOpen && <HolidaysModal d={d} prefill={holiday ? undefined : { start_date: date, end_date: date }} onClose={() => setHolidaysOpen(false)} />}
    </div>
  );
}
