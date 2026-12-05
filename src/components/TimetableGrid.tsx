import { useMemo, useState } from 'react';
import { Plus, Repeat, Trash2 } from 'lucide-react';
import type { Data } from '../hooks/useAttendance';
import type { Subject } from '../hooks/useAttendance';
import type { TimetableSlot } from '../lib/attendanceEngine';
import { longDate } from './DayParts';
import { DAY_NAMES, WEEK_ORDER } from '../lib/dayRules';
import { Modal, btnDanger, btnGhost, btnPrimary, card, inputCls } from './ui';

// Full class strings so Tailwind keeps them. Each subject gets a stable colour.
const PALETTE = [
  'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200',
  'bg-sky-100 text-sky-900 dark:bg-sky-500/15 dark:text-sky-200',
  'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200',
  'bg-rose-100 text-rose-900 dark:bg-rose-500/15 dark:text-rose-200',
  'bg-violet-100 text-violet-900 dark:bg-violet-500/15 dark:text-violet-200',
  'bg-teal-100 text-teal-900 dark:bg-teal-500/15 dark:text-teal-200',
  'bg-orange-100 text-orange-900 dark:bg-orange-500/15 dark:text-orange-200',
  'bg-pink-100 text-pink-900 dark:bg-pink-500/15 dark:text-pink-200',
];
const colourOf = (id: string) => PALETTE[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % PALETTE.length];
const hhmm = (t: string) => t.slice(0, 5);

type Target = { slot?: TimetableSlot; day: number | null; time: string };

/**
 * `slots` = the timetable as it is on the day being viewed. `from` = the first date an edit applies to
 * (null = the whole semester).
 */
export default function TimetableGrid({ d, slots, from }: { d: Data; slots: TimetableSlot[]; from: string | null }) {
  const [target, setTarget] = useState<Target | null>(null);
  const todayDow = new Date().getDay();
  const subjectOf = useMemo(() => new Map(d.subjects.map((s) => [s.id, s])), [d.subjects]);

  const hasSlots = (dow: number) => slots.some((s) => s.day_of_week === dow);
  const days = WEEK_ORDER.filter((dow) => (dow >= 1 && dow <= 6) || hasSlots(dow) || d.weekdayRules.some((r) => r.day_of_week === dow));
  /** Weekend columns may repeat another day's timetable (read-only here). */
  const sourceDay = (dow: number) => d.weekdayRules.find((r) => r.day_of_week === dow)?.follows_dow ?? dow;

  const cell = (dow: number, time: string) => slots.find((s) => s.day_of_week === sourceDay(dow) && hhmm(s.start_time) === time);
  const times = [...new Set(days.flatMap((dow) => slots.filter((s) => s.day_of_week === sourceDay(dow)).map((s) => hhmm(s.start_time))))].sort();

  // Consecutive periods of the same lab merge into one tall cell (rowSpan).
  const spans = useMemo(() => {
    const out = new Map<string, number>(); // "dow|rowIndex" -> rowSpan (0 = covered by the cell above)
    days.forEach((dow) => {
      let i = 0;
      while (i < times.length) {
        const s = cell(dow, times[i]);
        const sub = s && subjectOf.get(s.subject_id);
        let n = 1;
        if (s && sub?.category === 'practical')
          while (i + n < times.length && cell(dow, times[i + n])?.subject_id === s.subject_id) n++;
        out.set(`${dow}|${i}`, n);
        for (let k = 1; k < n; k++) out.set(`${dow}|${i + k}`, 0);
        i += n;
      }
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slots, d.weekdayRules, d.subjects]);

  if (!d.subjects.length) return <div className={`${card} text-center text-sm text-muted`}>Add a subject first, then build your timetable.</div>;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted">Tap a class to edit it, or a + to add one.</p>
        <button className={`${btnPrimary} shrink-0 whitespace-nowrap`} onClick={() => setTarget({ day: 1, time: '09:00' })}><Plus size={16} /> Add class</button>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-sm">
        <table className="w-full min-w-[560px] border-collapse text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 w-16 bg-subtle p-2 text-left text-[11px] font-semibold uppercase tracking-wide text-muted">Time</th>
              {days.map((dow) => {
                const src = sourceDay(dow);
                return (
                  <th key={dow} className={`border-l border-line p-2 text-center text-xs font-semibold ${dow === todayDow ? 'bg-brand-soft text-brand' : 'bg-subtle'}`}>
                    {DAY_NAMES[dow].slice(0, 3)}
                    {src !== dow && (
                      <span className="mt-0.5 flex items-center justify-center gap-1 text-[10px] font-normal text-muted">
                        <Repeat size={10} /> {DAY_NAMES[src].slice(0, 3)}
                      </span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {times.length === 0 && (
              <tr><td colSpan={days.length + 1} className="p-8 text-center text-sm text-muted">No classes yet. Use “Add class” or import from an image.</td></tr>
            )}
            {times.map((time, row) => (
              <tr key={time} className="border-t border-line">
                <th className="sticky left-0 z-10 bg-surface p-2 text-left text-xs font-medium tabular-nums text-muted">{time}</th>
                {days.map((dow) => {
                  const span = spans.get(`${dow}|${row}`);
                  if (span === 0) return null;
                  const slot = cell(dow, time);
                  const sub = slot && subjectOf.get(slot.subject_id);
                  const readOnly = sourceDay(dow) !== dow;
                  return (
                    <td key={dow} rowSpan={span} style={{ height: '1px' }} className={`border-l border-line p-1 align-middle ${dow === todayDow ? 'bg-brand-soft/30' : ''}`}>
                      {slot && sub ? (
                        <button
                          onClick={() => !readOnly && setTarget({ slot, day: dow, time })}
                          title={readOnly ? `Edit ${DAY_NAMES[sourceDay(dow)]}'s timetable to change this` : 'Edit'}
                          className={`flex h-full min-h-10 w-full flex-col items-center justify-center rounded-lg px-1.5 py-1.5 text-center text-xs font-medium leading-tight ${colourOf(sub.id)} ${readOnly ? 'cursor-default opacity-80' : 'transition active:scale-95'}`}>
                          {sub.name}
                          {sub.category === 'practical' && !/lab/i.test(sub.name) && <span className="mt-0.5 text-[9px] font-semibold uppercase tracking-wide opacity-70">Lab</span>}
                        </button>
                      ) : (
                        <button aria-label={`Add class on ${DAY_NAMES[dow]} at ${time}`} disabled={readOnly}
                          onClick={() => setTarget({ day: dow, time })}
                          className="flex min-h-10 w-full items-center justify-center rounded-lg text-muted/40 transition hover:bg-subtle hover:text-muted disabled:pointer-events-none">
                          {readOnly ? '' : <Plus size={14} />}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {target && <SlotModal d={d} target={target} subjects={d.subjects} from={from} onClose={() => setTarget(null)} />}
    </div>
  );
}

function SlotModal({ d, target, subjects, from, onClose }: { d: Data; target: Target; subjects: Subject[]; from: string | null; onClose: () => void }) {
  const editing = target.slot;
  const [day, setDay] = useState<number>(target.day ?? 1);
  const [time, setTime] = useState(target.time);
  const [subjectId, setSubjectId] = useState(editing?.subject_id ?? subjects[0].id);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    if (editing) {
      const patch: { start_time?: string; subject_id?: string } = {};
      if (time !== hhmm(editing.start_time)) patch.start_time = time;
      if (subjectId !== editing.subject_id) patch.subject_id = subjectId;
      if (Object.keys(patch).length) await d.updateSlot(editing.id, patch, from);
    } else {
      await d.addSlot(day, time, subjectId, from);
    }
    onClose();
  };

  return (
    <Modal title={editing ? 'Edit class' : 'Add class'} onClose={onClose}>
      <div className="space-y-3">
        {!editing && (
          <label className="block text-sm font-medium">Day
            <select className={`${inputCls} mt-1`} value={day} onChange={(e) => setDay(Number(e.target.value))}>
              {WEEK_ORDER.map((dow) => <option key={dow} value={dow}>{DAY_NAMES[dow]}</option>)}
            </select>
          </label>
        )}
        <label className="block text-sm font-medium">Start time
          <input type="time" className={`${inputCls} mt-1`} value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <label className="block text-sm font-medium">Subject
          <select className={`${inputCls} mt-1`} value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <p className="text-xs text-muted">
          {from
            ? `Applies from ${longDate(from)} onwards. Days before that keep the timetable they had.`
            : 'Applies to the whole semester, including days that have already passed.'}
        </p>
        <div className="flex flex-wrap justify-between gap-2 pt-1">
          {editing ? (
            <button className={btnDanger} disabled={busy} onClick={async () => { setBusy(true); await d.removeSlot(editing.id, from); onClose(); }}>
              <Trash2 size={16} /> Remove
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button className={btnGhost} onClick={onClose}>Cancel</button>
            <button className={btnPrimary} disabled={busy || !time} onClick={save}>Save</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
