import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import type { Data } from '../hooks/useAttendance';
import { holidayDays, holidayRange, validateHoliday, type Holiday } from '../lib/holidays';
import { Modal, btnGhost, btnPrimary, inputCls } from './ui';

/**
 * Holidays and breaks: one day or a whole range (exam week, vacation). Classes you have not marked
 * on those dates are skipped: no reminders, no effect on any percentage. Nothing is written per day,
 * so removing the holiday brings every class back exactly as it was.
 */
export function HolidaysModal({ d, prefill, onClose }: {
  d: Data; prefill?: { start_date: string; end_date: string }; onClose: () => void;
}) {
  const [editing, setEditing] = useState<Holiday | null>(null);
  const [label, setLabel] = useState('');
  const [from, setFrom] = useState(prefill?.start_date ?? '');
  const [to, setTo] = useState(prefill?.end_date ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const list = [...d.holidays].sort((a, b) => a.start_date.localeCompare(b.start_date));
  const draft = { start_date: from, end_date: to, label: label.trim() };
  const problem = from && to ? validateHoliday(draft) : null;

  const reset = () => { setEditing(null); setLabel(''); setFrom(''); setTo(''); setMsg(null); };

  const save = async () => {
    const err = validateHoliday(draft);
    if (err) { setMsg(err); return; }
    setBusy(true);
    const ok = editing ? await d.updateHoliday(editing.id, draft) : await d.addHoliday(draft);
    setBusy(false);
    if (ok) reset(); else setMsg('Could not save. Check your connection and try again.');
  };

  const remove = async (h: Holiday) => {
    if (window.confirm(`Remove "${h.label || 'Holiday'}" (${holidayRange(h)})? Those days go back to normal.`)) {
      await d.removeHoliday(h.id);
      if (editing?.id === h.id) reset();
    }
  };

  return (
    <Modal title="Holidays and breaks" onClose={onClose}>
      <div className="space-y-4">
        {!d.v4Ready && (
          <p className="rounded-xl border border-amber-300/60 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            Holiday ranges need a one-time database update. Run <b>supabase/migrations/004_versions_holidays_od.sql</b> in the
            Supabase SQL editor, then reload.
          </p>
        )}

        <fieldset disabled={!d.v4Ready} className="space-y-3">
          <label className="block text-sm font-medium">Name (optional)
            <input className={`${inputCls} mt-1`} value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder="Diwali break, Exam week..." />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-sm font-medium">From
              <input type="date" className={`${inputCls} mt-1`} value={from}
                onChange={(e) => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value); }} />
            </label>
            <label className="block text-sm font-medium">To (last day)
              <input type="date" className={`${inputCls} mt-1`} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
          {(problem || msg) && <p className="text-xs text-rose-600 dark:text-rose-400">{problem ?? msg}</p>}
          {!problem && from && to && (
            <p className="text-xs text-muted">{holidayDays(draft)} day{holidayDays(draft) > 1 ? 's' : ''}. Classes you have not marked in this range are skipped.</p>
          )}
          <div className="flex gap-2">
            <button className={`${btnPrimary} flex-1`} onClick={save} disabled={busy || !from || !to || !!problem}>
              {editing ? 'Save changes' : 'Add holiday'}
            </button>
            {editing && <button className={btnGhost} onClick={reset}>Cancel</button>}
          </div>
        </fieldset>

        <div className="border-t border-line pt-3">
          <p className="mb-2 text-sm font-semibold">Your holidays</p>
          {list.length === 0 ? (
            <p className="text-xs text-muted">None yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {list.map((h) => (
                <li key={h.id} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{h.label || 'Holiday'}</p>
                    <p className="text-xs text-muted">{holidayRange(h)} · {holidayDays(h)} day{holidayDays(h) > 1 ? 's' : ''}</p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button aria-label="Edit holiday" className="rounded-lg p-2 text-muted hover:bg-subtle hover:text-fg"
                      onClick={() => { setEditing(h); setLabel(h.label); setFrom(h.start_date); setTo(h.end_date); setMsg(null); }}><Pencil size={15} /></button>
                    <button aria-label="Remove holiday" className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                      onClick={() => remove(h)}><Trash2 size={15} /></button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
