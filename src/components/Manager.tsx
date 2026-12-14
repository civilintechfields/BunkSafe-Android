import { useState } from 'react';
import { ImageUp, List, Pencil, Plus, Table2, Trash2 } from 'lucide-react';
import type { Data, Subject, SubjectInput } from '../hooks/useAttendance';
import { activeSlots, toISODate, type SubjectCategory } from '../lib/attendanceEngine';
import { longDate } from './DayParts';
import ImportTimetable from './ImportTimetable';
import TimetableGrid from './TimetableGrid';
import { WeekendRules } from './FollowDay';
import { btnGhost, btnPrimary, card, inputCls } from './ui';

const DAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];

export default function Manager({ d }: { d: Data }) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [view, setViewState] = useState<'table' | 'list'>(() => {
    try { return localStorage.getItem('bunksafe-tt-view') === 'list' ? 'list' : 'table'; } catch { return 'table'; }
  });
  const setView = (v: 'table' | 'list') => {
    setViewState(v);
    try { localStorage.setItem('bunksafe-tt-view', v); } catch { /* storage unavailable */ }
  };

  // Which day's timetable is on screen, and from when an edit applies.
  const todayIso = toISODate(new Date());
  const [asOf, setAsOf] = useState(todayIso);
  const [whole, setWhole] = useState(() => !d.logs.length && !d.slots.some((s) => s.effective_from || s.effective_to));
  const from = d.v4Ready && !whole ? asOf : null;
  const slotsNow = activeSlots(d.slots, asOf);
  const changeDates = [...new Set(d.slots.flatMap((s) => (s.effective_from ? [s.effective_from.slice(0, 10)] : [])))].sort();

  const nextFreeTime = (day: number) => {
    const used = new Set(slotsNow.filter((s) => s.day_of_week === day).map((s) => s.start_time.slice(0, 5)));
    for (let h = 8; h < 20; h++) {
      const t = `${String(h).padStart(2, '0')}:00`;
      if (!used.has(t)) return t;
    }
    return '20:00';
  };

  return (
    <section className="space-y-6">
      <button onClick={() => setImporting(true)}
        className="flex w-full items-center gap-3 rounded-2xl bg-gradient-to-br from-green-600 to-emerald-600 p-4 text-left text-white shadow-lg shadow-green-600/20 transition active:scale-[0.98]">
        <span className="rounded-xl bg-white/20 p-2.5"><ImageUp size={22} /></span>
        <span>
          <span className="block font-semibold">Import timetable from image</span>
          <span className="block text-xs text-white/80">Snap or upload your timetable and skip the typing</span>
        </span>
      </button>
      {importing && <ImportTimetable d={d} onClose={() => setImporting(false)} />}

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-bold tracking-tight">Weekly timetable</h1>
          <div className="inline-flex rounded-xl border border-line bg-surface p-1" role="tablist" aria-label="Timetable view">
            {([['table', 'Table', Table2], ['list', 'List', List]] as const).map(([id, label, Icon]) => (
              <button key={id} role="tab" aria-selected={view === id} onClick={() => setView(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${view === id ? 'bg-brand-solid text-white' : 'text-muted hover:text-fg'}`}>
                <Icon size={14} />{label}
              </button>
            ))}
          </div>
        </div>
        <WeekendRules d={d} />

        <div className="rounded-2xl border border-line bg-surface p-3 text-sm shadow-sm">
          {d.v4Ready ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-xs font-medium text-muted">Timetable on
                  <input type="date" className={`${inputCls} !w-auto !py-1.5`} value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} />
                </label>
                {asOf !== todayIso && <button className={`${btnGhost} !px-2.5 !py-1.5 text-xs`} onClick={() => setAsOf(todayIso)}>Today</button>}
                {changeDates.map((c) => (
                  <button key={c} onClick={() => setAsOf(c)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${asOf === c ? 'border-brand-solid bg-brand-soft text-brand' : 'border-line text-muted hover:text-fg'}`}>
                    Changed {new Date(+c.slice(0, 4), +c.slice(5, 7) - 1, +c.slice(8, 10)).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                  </button>
                ))}
              </div>
              <label className="flex items-start gap-2 text-xs">
                <input type="checkbox" className="mt-0.5 accent-green-600" checked={whole} onChange={(e) => setWhole(e.target.checked)} />
                <span>
                  <span className="font-medium">Apply my edits to the whole semester</span>
                  <span className="block text-muted">
                    {whole
                      ? 'Past days change too. Good while you are first setting the timetable up.'
                      : `Edits start on ${longDate(asOf)}. Days before that keep their old timetable.`}
                  </span>
                </span>
              </label>
            </div>
          ) : (
            <p className="text-xs text-muted">
              Tip: run <b>supabase/migrations/004_versions_holidays_od.sql</b> to change your timetable from a date
              without touching past days.
            </p>
          )}
        </div>

        {view === 'table' && <TimetableGrid d={d} slots={slotsNow} from={from} />}
        {view === 'list' && DAYS.map(([dow, label]) => {
          const daySlots = slotsNow.filter((s) => s.day_of_week === dow)
            .sort((a, b) => a.start_time.localeCompare(b.start_time));
          return (
            <div key={dow} className={card}>
              <div className="mb-2 flex items-center justify-between">
                <p className="font-semibold">{label}</p>
                <button className={btnGhost} disabled={!d.subjects.length}
                  onClick={() => d.addSlot(dow, nextFreeTime(dow), d.subjects[0].id, from)}><Plus size={14} /> Slot</button>
              </div>
              {daySlots.length === 0 && <p className="text-xs text-muted">No classes</p>}
              <div className="space-y-2">
                {daySlots.map((s) => (
                  <div key={s.id + s.start_time} className="flex items-center gap-2">
                    <input type="time" className={`${inputCls} w-28!`} defaultValue={s.start_time.slice(0, 5)}
                      onBlur={(e) => e.target.value && e.target.value !== s.start_time.slice(0, 5) && d.updateSlot(s.id, { start_time: e.target.value }, from)} />
                    <select className={inputCls} value={s.subject_id} onChange={(e) => d.updateSlot(s.id, { subject_id: e.target.value }, from)}>
                      {d.subjects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                    <button aria-label="Remove slot" className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10" onClick={() => d.removeSlot(s.id, from)}><Trash2 size={16} /></button>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold tracking-tight">Subjects</h1>
          <button className={btnPrimary} onClick={() => setEditing('new')}><Plus size={16} /> Add</button>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
        {editing === 'new' && (
          <SubjectForm onCancel={() => setEditing(null)} onSave={async (v) => { await d.saveSubject(null, v); setEditing(null); }} />
        )}
        {d.subjects.map((s) =>
          editing === s.id ? (
            <SubjectForm key={s.id} initial={s} onCancel={() => setEditing(null)}
              onSave={async (v) => { await d.saveSubject(s.id, v); setEditing(null); }} />
          ) : (
            <div key={s.id} className={`${card} flex items-center justify-between !p-3`}>
              <div>
                <p className="font-medium">{s.name}</p>
                <p className="text-xs capitalize text-muted">
                  {s.category} · Min {s.min_attendance_pct}% · FoS +{s.fos_buffer_pct}% · weight {s.slot_weight}{s.exclude_from_total ? ' · not in total' : ''}
                </p>
              </div>
              <div className="flex gap-1">
                <button aria-label="Edit" className="rounded-lg p-2 text-muted hover:bg-subtle" onClick={() => setEditing(s.id)}><Pencil size={16} /></button>
                <button aria-label="Delete" className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                  onClick={() => confirm(`Delete "${s.name}" and ALL its attendance logs?`) && d.deleteSubject(s.id)}><Trash2 size={16} /></button>
              </div>
            </div>
          ),
        )}
        </div>
      </div>
    </section>
  );
}

function SubjectForm({ initial, onSave, onCancel }: {
  initial?: Subject; onSave: (v: SubjectInput) => Promise<void>; onCancel: () => void;
}) {
  const [v, setV] = useState<SubjectInput>({
    name: initial?.name ?? '',
    category: initial?.category ?? 'theory',
    min_attendance_pct: initial?.min_attendance_pct ?? 75,
    fos_buffer_pct: initial?.fos_buffer_pct ?? 5,
    slot_weight: initial?.slot_weight ?? 1,
    exclude_from_total: initial?.exclude_from_total ?? false,
  });
  const num = (k: 'min_attendance_pct' | 'fos_buffer_pct' | 'slot_weight', label: string, step = 1) => (
    <label className="text-xs font-medium text-muted">{label}
      <input type="number" step={step} min={0} className={`${inputCls} mt-1`} value={v[k]}
        onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })} />
    </label>
  );
  const valid = v.name.trim() && v.min_attendance_pct <= 100 && v.fos_buffer_pct <= 100 && v.slot_weight >= 1;

  return (
    <div className={`${card} space-y-3 border-brand-solid/60 md:col-span-2`}>
      <input className={inputCls} placeholder="Subject name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
      <div className="grid grid-cols-2 gap-2">
        {(['theory', 'practical'] as SubjectCategory[]).map((c) => (
          <button key={c} onClick={() => setV({ ...v, category: c })}
            className={`rounded-xl border py-2.5 text-sm font-medium capitalize ${v.category === c ? 'border-brand-solid bg-brand-solid text-white' : 'border-line bg-surface text-muted hover:bg-subtle'}`}>{c}</button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {num('min_attendance_pct', 'Min %')}
        {num('fos_buffer_pct', 'FoS buffer %')}
        {num('slot_weight', 'Slot weight')}
      </div>
      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface p-3 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--brand-solid,#16a34a)]" checked={!v.exclude_from_total}
          onChange={(e) => setV({ ...v, exclude_from_total: !e.target.checked })} />
        <span>
          <span className="font-medium">Count in total attendance</span>
          <span className="block text-xs text-muted">Untick for things like mentoring or self learning: it is still tracked on its own, but left out of the overall, theory and practical totals.</span>
        </span>
      </label>
      <div className="flex justify-end gap-2">
        <button className={btnGhost} onClick={onCancel}>Cancel</button>
        {/* exclude_from_total is only sent when it is (or was) true, so saving works before migration 006 is run */}
        <button className={btnPrimary} disabled={!valid} onClick={() => {
          const { exclude_from_total, ...rest } = v;
          onSave({ ...rest, name: v.name.trim(), ...(exclude_from_total || initial?.exclude_from_total ? { exclude_from_total } : {}) });
        }}>Save</button>
      </div>
    </div>
  );
}
