import { useMemo, useState } from 'react';
import { CalendarClock, Plane, Plus, ShieldAlert, ShieldCheck, ShieldQuestion, Sparkles, X } from 'lucide-react';
import { roundPct, toISODate } from '../lib/attendanceEngine';
import type { Data } from '../hooks/useAttendance';
import { suggestBunkDays, type BunkDay } from '../lib/bunkDays';
import { expandRange, longestSafeLeave, planLeave, type LeaveMode, type SafeLeave, type Verdict } from '../lib/leavePlanner';
import { Modal, btnGhost, btnPrimary, inputCls } from './ui';

const nice = (iso: string) =>
  new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

const VERDICT: Record<Verdict, { Icon: typeof ShieldCheck; cls: string; text: string }> = {
  none: { Icon: ShieldQuestion, cls: 'bg-subtle text-muted', text: 'No unmarked classes fall on these dates, so nothing changes.' },
  safe: { Icon: ShieldCheck, cls: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200', text: 'Safe: every subject stays above its safety target.' },
  caution: { Icon: ShieldAlert, cls: 'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200', text: 'Careful: you stay above the minimum, but some subjects dip inside their safety buffer.' },
  danger: { Icon: ShieldAlert, cls: 'bg-rose-100 text-rose-900 dark:bg-rose-500/15 dark:text-rose-200', text: 'Not safe: at least one subject falls below its minimum.' },
};
const STATUS_TXT = { SAFE: 'text-emerald-600 dark:text-emerald-400', WARNING_FOS: 'text-amber-600 dark:text-amber-400', CRITICAL: 'text-rose-600 dark:text-rose-400' } as const;

/** "What if I miss these days?" Uses the same maths as the Analytics tab. */
export default function LeavePlanner({ d, onClose }: { d: Data; onClose: () => void }) {
  const today = toISODate(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState('');
  const [ranges, setRanges] = useState<{ from: string; to: string }[]>([]);
  const [mode, setMode] = useState<LeaveMode>('absent');
  const [keepBuffer, setKeepBuffer] = useState(true);
  const [safe, setSafe] = useState<SafeLeave | null>(null);

  const dates = useMemo(() => ranges.flatMap((r) => expandRange(r.from, r.to)), [ranges]);
  const input = useMemo(() => ({
    subjects: d.subjects, slots: d.slots, logs: d.logs, events: d.events, holidays: d.holidays, weekdayRules: d.weekdayRules, dateOverrides: d.dateOverrides,
  }), [d.subjects, d.slots, d.logs, d.events, d.holidays, d.weekdayRules, d.dateOverrides]);
  const plan = useMemo(() => (dates.length ? planLeave(input, dates, mode) : null), [input, dates, mode]);
  const advice = useMemo(() => suggestBunkDays(input, today, 21), [input, today]);
  const planDay = (iso: string) => { setRanges((p) => (p.some((r) => r.from <= iso && iso <= r.to) ? p : [...p, { from: iso, to: iso }])); setSafe(null); };

  const add = () => {
    const end = to || from;
    if (!from || end < from) return;
    setRanges((p) => [...p, { from, to: end }]);
    setTo('');
    setSafe(null);
  };
  const findSafe = () => setSafe(longestSafeLeave(input, from, mode, keepBuffer));
  const useSafe = () => {
    if (!safe?.lastSafe || safe.days < 1) return;
    setRanges([{ from, to: safe.lastSafe }]);
    setSafe(null);
  };
  const V = plan ? VERDICT[plan.verdict] : null;
  const label = 'block text-xs font-medium text-muted';

  return (
    <Modal title="Leave planner" onClose={onClose} wide>
      <div className="space-y-4">
        <p className="text-sm text-muted">
          Pick the days you plan to miss. You will see what happens to every subject before you decide. Nothing is saved or marked.
        </p>

        <BestDays advice={advice} onPlan={planDay} />

        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="How the days count">
          {([['absent', 'I will be absent'], ['od', 'On duty (OD) approved']] as const).map(([id, text]) => (
            <button key={id} role="radio" aria-checked={mode === id} onClick={() => { setMode(id); setSafe(null); }}
              className={`rounded-xl border px-3 py-2 text-xs font-medium transition active:scale-95 ${mode === id ? 'border-brand-solid bg-brand-soft text-brand' : 'border-line text-muted hover:bg-subtle'}`}>
              {text}
            </button>
          ))}
        </div>
        {mode === 'od' && <p className="text-xs text-muted">OD counts as attended only once your college approves it. If it is rejected it behaves like an absence.</p>}

        <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <label className={`${label} min-w-0`}>From
            <input type="date" className={`${inputCls} mt-1 min-w-0`} min={today} value={from} onChange={(e) => { setFrom(e.target.value); setSafe(null); }} />
          </label>
          <label className={`${label} min-w-0`}>To (optional)
            <input type="date" className={`${inputCls} mt-1 min-w-0`} min={from || today} value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button className={`${btnPrimary} col-span-2 sm:col-span-1`} onClick={add} disabled={!from} aria-label="Add these dates"><Plus size={16} /> Add</button>
        </div>

        {ranges.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Planned leave">
            {ranges.map((r, i) => (
              <li key={`${r.from}${r.to}${i}`} className="flex items-center gap-1 rounded-full border border-line bg-subtle py-1 pl-3 pr-1.5 text-xs">
                {r.from === r.to ? nice(r.from) : `${nice(r.from)} to ${nice(r.to)}`}
                <button aria-label="Remove" className="rounded-full p-1 text-muted hover:text-fg" onClick={() => setRanges((p) => p.filter((_, j) => j !== i))}><X size={12} /></button>
              </li>
            ))}
          </ul>
        )}

        {plan && V && (
          <div className="space-y-3">
            <div role="status" className={`flex items-start gap-2 rounded-xl p-3 text-sm ${V.cls}`}>
              <V.Icon size={18} className="mt-0.5 shrink-0" />
              <span>
                <b>{plan.dates.length} day{plan.dates.length > 1 ? 's' : ''}, {plan.classes} class{plan.classes === 1 ? '' : 'es'}.</b> {V.text}
              </span>
            </div>

            <ul className="space-y-2">
              {plan.rows.filter((r) => r.missed > 0).map((r) => (
                <li key={r.id} className="rounded-xl border border-line bg-app/60 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-semibold">{r.name}</p>
                    <span className="shrink-0 text-xs text-muted">{r.missed} class{r.missed > 1 ? 'es' : ''}</span>
                  </div>
                  <p className="mt-1 text-sm tabular-nums">
                    {r.before.hasData ? `${roundPct(r.before.currentPercentage, 1)}%` : 'no data'} {'→ '}
                    <b className={STATUS_TXT[r.after.status]}>{roundPct(r.after.currentPercentage, 1)}%</b>
                    <span className="ml-2 text-xs text-muted">min {r.after.minPct}%</span>
                  </p>
                  {r.after.status === 'CRITICAL' && r.before.hasData && (
                    <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                      You would need to attend {Number.isFinite(r.after.classesNeededForMin) ? r.after.classesNeededForMin : 'many'} classes in a row to get back to {r.after.minPct}%.
                    </p>
                  )}
                  {!r.before.hasData && <p className="mt-1 text-xs text-muted">No history yet for this subject, so it is not counted in the verdict.</p>}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-2 border-t border-line pt-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold"><CalendarClock size={16} className="text-brand" /> How long can I stay away from {from ? nice(from) : 'the start date'}?</p>
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" className="h-4 w-4 accent-green-600" checked={keepBuffer} onChange={(e) => { setKeepBuffer(e.target.checked); setSafe(null); }} />
            Keep my safety buffer (stay above minimum + FoS)
          </label>
          <button className={btnGhost} onClick={findSafe} disabled={!from || !d.subjects.length}><Plane size={16} /> Find my longest safe leave</button>
          {safe && (
            <div role="status" className="rounded-xl bg-subtle p-3 text-sm">
              {safe.days < 1 ? (
                <p>Any leave starting then would push <b>{safe.breaker}</b> {keepBuffer ? 'inside its safety buffer or below its minimum' : 'below its minimum'}.</p>
              ) : safe.firstBreak ? (
                <>
                  <p>You can be away <b>{safe.days} day{safe.days > 1 ? 's' : ''}</b> (up to {nice(safe.lastSafe!)}, {safe.classes} class{safe.classes === 1 ? '' : 'es'}). On {nice(safe.firstBreak)}, <b>{safe.breaker}</b> would drop too low.</p>
                  <button className="mt-2 text-xs font-medium text-brand" onClick={useSafe}>Use this range</button>
                </>
              ) : (
                <p>No subject drops below its limit for the next {safe.days} days.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

const DAY_LABEL = (d: BunkDay) => nice(d.date);

/** The next three weeks, ranked by how little skipping each day would cost you. */
function BestDays({ advice, onPlan }: { advice: ReturnType<typeof suggestBunkDays>; onPlan: (iso: string) => void }) {
  const { best, caution, mustAttend, together } = advice;
  if (!best.length && !caution.length && !mustAttend.length) {
    return (
      <div className="rounded-xl border border-line bg-app/60 p-3 text-sm text-muted">
        <span className="inline-flex items-center gap-1.5 font-medium text-fg"><Sparkles size={15} /> Best days to skip</span>
        <p className="mt-1 text-xs">No upcoming unmarked classes in the next 3 weeks.</p>
      </div>
    );
  }
  const top = best.slice(0, 5);
  return (
    <div className="space-y-2.5 rounded-xl border border-line bg-app/60 p-3">
      <div>
        <p className="inline-flex items-center gap-1.5 text-sm font-semibold"><Sparkles size={15} className="text-brand" /> Best days to skip (next 3 weeks)</p>
        <p className="text-xs text-muted">Each day is judged on its own, skipping all of its classes. Cheapest first.</p>
      </div>

      {together.dates.length > 0 && (
        <p className="rounded-lg bg-emerald-100 px-2.5 py-2 text-xs text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200">
          Together you can skip up to <b>{together.dates.length} of these days</b> ({together.classes} class{together.classes === 1 ? '' : 'es'}) and
          every subject stays above its safety target: {together.dates.map((x) => nice(x)).join(', ')}.
        </p>
      )}
      {top.length === 0 && <p className="text-xs text-amber-700 dark:text-amber-300">No day is completely safe to skip right now. Every one dips a subject into its safety buffer or below.</p>}

      <ul className="space-y-1.5">
        {top.map((d) => (
          <li key={d.date} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-2">
            <div className="min-w-0">
              <p className="text-sm font-medium">{DAY_LABEL(d)} <span className="text-xs font-normal text-muted">· {d.classes} class{d.classes === 1 ? '' : 'es'}</span></p>
              <p className="truncate text-xs text-muted">
                costs {d.cost.toFixed(1)} pts · {d.subjects.map((x) => x.name).join(', ')}
              </p>
            </div>
            <button className={`${btnGhost} !px-2.5 !py-1.5 text-xs`} onClick={() => onPlan(d.date)}><Plus size={13} /> Plan</button>
          </li>
        ))}
      </ul>

      {caution.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium text-amber-700 dark:text-amber-300">{caution.length} risky day{caution.length > 1 ? 's' : ''} (you would dip into a safety buffer)</summary>
          <ul className="mt-1.5 space-y-1 text-muted">
            {caution.map((d) => <li key={d.date}>{DAY_LABEL(d)}: {d.limiting ?? d.subjects[0]?.name} gets close to its limit.</li>)}
          </ul>
        </details>
      )}
      {mustAttend.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium text-rose-700 dark:text-rose-300">{mustAttend.length} day{mustAttend.length > 1 ? 's' : ''} you should attend</summary>
          <ul className="mt-1.5 space-y-1 text-muted">
            {mustAttend.map((d) => <li key={d.date}>{DAY_LABEL(d)}: skipping puts {d.limiting ?? d.subjects[0]?.name} under its minimum.</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
