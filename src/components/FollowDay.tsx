import { useState } from 'react';
import { CalendarClock, Check, Info } from 'lucide-react';
import type { Data } from '../hooks/useAttendance';
import { activeSlots, toISODate } from '../lib/attendanceEngine';
import { DAY_NAMES, WEEK_ORDER, resolveFollow, weekdayOfISO } from '../lib/dayRules';
import { Modal, btnGhost, btnPrimary, card, inputCls } from './ui';

export const MIGRATION_HINT = 'Run supabase/migrations/002_day_rules.sql in the Supabase SQL editor to enable this.';

function NeedsMigration() {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
      <Info size={16} className="mt-0.5 shrink-0" />
      <span>{MIGRATION_HINT}</span>
    </div>
  );
}

/** Pick which weekday's timetable a date should run, once or every week. */
export function FollowDayModal({ d, date, onClose }: { d: Data; date: string; onClose: () => void }) {
  const real = weekdayOfISO(date);
  const current = resolveFollow(date, d.weekdayRules, d.dateOverrides);
  const [choice, setChoice] = useState<number>(current.follows ?? real);
  const [scope, setScope] = useState<'today' | 'every'>(current.source === 'rule' ? 'every' : 'today');
  const [busy, setBusy] = useState(false);

  const slotsOnDate = activeSlots(d.slots, date);
  const count = (dow: number) => slotsOnDate.filter((s) => s.day_of_week === dow).length;
  const marked = d.logs.filter((l) => l.date.slice(0, 10) === date).length;
  const ruleExists = d.weekdayRules.some((r) => r.day_of_week === real);

  const apply = async () => {
    setBusy(true);
    let ok = true;
    if (scope === 'every') {
      ok = await d.setWeekdayRule(real, choice === real ? null : choice);
      if (ok && current.source === 'date') ok = await d.setDateOverride(date, null); // the recurring rule now decides
    } else if (choice === real && !ruleExists) {
      ok = await d.setDateOverride(date, null); // plain regular day: nothing to store
    } else {
      ok = await d.setDateOverride(date, choice); // choice may equal `real`: "regular today" despite a weekly rule
    }
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal title={date === toISODate(new Date()) ? 'Which timetable today?' : 'Which timetable for this day?'} onClose={onClose}>
      {!d.rulesReady ? <NeedsMigration /> : (
        <div className="space-y-4">
          <p className="text-sm text-muted">
            Colleges often run another day's schedule (a working Saturday, or Monday following Friday's timetable).
            Choose the timetable to use.
          </p>

          <div className="space-y-2" role="radiogroup" aria-label="Timetable to follow">
            {WEEK_ORDER.map((dow) => {
              const n = count(dow);
              const disabled = n === 0 && dow !== real;
              const on = choice === dow;
              return (
                <button key={dow} role="radio" aria-checked={on} disabled={disabled} onClick={() => setChoice(dow)}
                  className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left text-sm transition ${
                    on ? 'border-brand-solid bg-brand-soft' : 'border-line hover:bg-subtle'
                  } ${disabled ? 'cursor-not-allowed opacity-40' : ''}`}>
                  <span>
                    <span className="font-medium">{DAY_NAMES[dow]}{dow === real && ' (its own timetable)'}</span>
                    <span className="block text-xs text-muted">{n ? `${n} class${n > 1 ? 'es' : ''}` : 'No classes'}</span>
                  </span>
                  {on && <Check size={18} className="text-brand" />}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="How long">
            {([['today', 'Only this date'], ['every', `Every ${DAY_NAMES[real]}`]] as const).map(([id, label]) => (
              <button key={id} role="radio" aria-checked={scope === id} onClick={() => setScope(id)}
                className={`rounded-xl border py-2.5 text-sm font-medium transition ${
                  scope === id ? 'border-brand-solid bg-brand-solid text-white' : 'border-line text-muted hover:bg-subtle'
                }`}>{label}</button>
            ))}
          </div>

          {marked > 0 && (
            <p className="text-xs text-muted">
              You've already marked {marked} class{marked > 1 ? 'es' : ''} on this date. They stay in your attendance and may show as extra classes.
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            {current.source === 'date' && (
              <button className={btnGhost} disabled={busy} onClick={async () => { setBusy(true); if (await d.setDateOverride(date, null)) onClose(); setBusy(false); }}>
                Reset this date
              </button>
            )}
            <button className={btnGhost} onClick={onClose}>Cancel</button>
            <button className={btnPrimary} disabled={busy} onClick={apply}>Apply</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Timetable-tab card: recurring rules for the weekend (e.g. "Saturday follows Monday"). */
export function WeekendRules({ d }: { d: Data }) {
  const nowSlots = activeSlots(d.slots, toISODate(new Date()));
  const options = WEEK_ORDER.filter((dow) => dow >= 1 && dow <= 5);
  return (
    <div className={`${card} space-y-3`}>
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-brand-soft p-2 text-brand"><CalendarClock size={18} /></span>
        <div>
          <h2 className="font-semibold">Weekend timetable</h2>
          <p className="text-xs text-muted">
            Have classes on Saturday or Sunday that repeat another day's schedule? Choose it here. For a one-off swap, use
            “Which timetable today?” on the Today tab.
          </p>
        </div>
      </div>
      {!d.rulesReady ? <NeedsMigration /> : (
        <div className="grid gap-2 sm:grid-cols-2">
          {([6, 0] as const).map((dow) => {
            const rule = d.weekdayRules.find((r) => r.day_of_week === dow);
            const own = nowSlots.filter((s) => s.day_of_week === dow).length;
            return (
              <label key={dow} className="block text-xs font-medium text-muted">
                {DAY_NAMES[dow]}
                <select className={`${inputCls} mt-1`} value={rule?.follows_dow ?? 'none'}
                  onChange={(e) => void d.setWeekdayRule(dow, e.target.value === 'none' ? null : Number(e.target.value))}>
                  <option value="none">{own ? `Own timetable (${own} classes)` : 'No classes'}</option>
                  {options.map((o) => (
                    <option key={o} value={o} disabled={!nowSlots.some((s) => s.day_of_week === o)}>
                      Follow {DAY_NAMES[o]}'s timetable
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
