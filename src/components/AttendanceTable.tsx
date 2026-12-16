import { useState } from 'react';
import { Minus, Pencil, Plus } from 'lucide-react';
import { calculateSubjectStats, roundPct, type GroupStats, type SubjectConfig, type SubjectStats } from '../lib/attendanceEngine';
import type { Data } from '../hooks/useAttendance';
import { Modal, btnGhost, btnPrimary, fmt, inputCls } from './ui';

export interface TableRow { subject: SubjectConfig; stats: SubjectStats }

const pctText = (s: SubjectStats) => (s.hasData ? String(roundPct(s.currentPercentage, 2)) : '—');
const num = (n: number) => String(roundPct(n, 2));
/** Lectures you can miss in a row and stay at or above the minimum / must attend in a row to get back to it. */
const skippable = (s: SubjectStats) => (s.hasData ? fmt(s.hardSkipsRemaining) : '—');
const mustAttend = (s: SubjectStats) => (s.hasData ? fmt(s.classesNeededForMin) : '—');

/** The same layout as the university portal: Subject | Total | Present | %, one table per type, with the overall figure underneath. */
export function UniversityTable({ rows, theory, practical, includeOD, d }: {
  rows: TableRow[]; theory: GroupStats; practical: GroupStats; includeOD: boolean; d: Data;
}) {
  const [fixing, setFixing] = useState<SubjectConfig | null>(null);
  const groups = [
    { title: 'Theory', cat: 'theory', g: theory, count: 'Lectures' },
    { title: 'Practical', cat: 'practical', g: practical, count: 'Practicals' },
  ] as const;
  const shown = groups.filter((x) => rows.some((r) => r.subject.category === x.cat));

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted">
        Same layout as the university portal, so you can compare line by line. Tap the pencil on a subject if the university shows different numbers.
      </p>
      <p className="text-xs text-muted">
        <b className="text-fg">Skippable</b> = lectures you can miss and still stay at or above the minimum.{' '}
        <b className="text-fg">Must attend</b> = lectures you have to attend in a row to get back to the minimum.
      </p>
      {shown.map(({ title, cat, g, count }) => {
        const list = rows.filter((r) => r.subject.category === cat);
        return (
          <div key={cat} className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
            <table className="w-full table-fixed border-collapse text-sm">
              <caption className="bg-subtle px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted">{title}</caption>
              <colgroup><col /><col className="w-11" /><col className="w-[3.4rem]" /><col className="w-[3.4rem]" /><col className="hidden w-16 sm:table-column" /><col className="hidden w-[4.5rem] sm:table-column" /><col className="w-8" /></colgroup>
              <thead>
                <tr className="border-b border-line text-[10px] uppercase tracking-wide text-muted">
                  <th className="px-2.5 py-2 text-left font-semibold">Subject</th>
                  <th className="px-0 py-2 text-center font-semibold">Total</th>
                  <th className="px-0 py-2 text-center font-semibold">Present</th>
                  <th className="px-1 py-2 text-center font-semibold">%</th>
                  <th className="hidden px-1 py-2 text-center font-semibold sm:table-cell">Skippable</th>
                  <th className="hidden px-1 py-2 text-center font-semibold sm:table-cell">Must attend</th>
                  <th><span className="sr-only">Fix</span></th>
                </tr>
              </thead>
              <tbody>
                {list.map(({ subject, stats: s }) => {
                  const low = s.hasData && s.currentPercentage < s.minPct;
                  const adjusted = !!(Number(subject.adj_conducted) || Number(subject.adj_attended));
                  return (
                    <tr key={subject.id} className="border-b border-line/60 last:border-0">
                      <td className="break-words px-2.5 py-2.5 leading-snug">
                        {subject.name}
                        <span className="block text-[10px] text-muted">
                          {subject.exclude_from_total && 'Not in total'}
                          {subject.exclude_from_total && adjusted && ' · '}
                          {adjusted && 'Adjusted to match the university'}
                        </span>
                        {/* phones: no room for two more columns, so they sit under the name */}
                        <span className="mt-1 flex flex-wrap gap-1 sm:hidden">
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">Skippable {skippable(s)}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${s.hasData && s.classesNeededForMin > 0 ? 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300' : 'bg-subtle text-muted'}`}>Must attend {mustAttend(s)}</span>
                        </span>
                      </td>
                      <td className="px-1 py-2.5 text-center tabular-nums">{num(s.totalConducted)}</td>
                      <td className="px-1 py-2.5 text-center tabular-nums">{num(s.attended)}</td>
                      <td className={`px-1 py-2.5 text-center tabular-nums ${low ? 'font-semibold text-rose-600 underline dark:text-rose-400' : ''}`}>{pctText(s)}</td>
                      <td className="hidden px-1 py-2.5 text-center tabular-nums text-emerald-700 dark:text-emerald-400 sm:table-cell">{skippable(s)}</td>
                      <td className={`hidden px-1 py-2.5 text-center tabular-nums sm:table-cell ${s.hasData && s.classesNeededForMin > 0 ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}`}>{mustAttend(s)}</td>
                      <td className="pr-0.5 text-center">
                        <button aria-label={`Fix ${subject.name} totals`} className="rounded-lg p-1 text-muted hover:bg-subtle" onClick={() => setFixing(subject)}>
                          <Pencil size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-line bg-subtle/60 font-semibold">
                  <td className="px-2.5 py-2 text-right text-xs text-muted">Total</td>
                  <td className="px-1 py-2 text-center tabular-nums">{num(g.conducted)}</td>
                  <td className="px-1 py-2 text-center tabular-nums">{num(g.attended)}</td>
                  <td colSpan={2} className="sm:hidden" /><td colSpan={4} className="hidden sm:table-cell" />
                </tr>
              </tfoot>
            </table>
            <p className="px-3 py-3 text-center text-base font-semibold">
              Overall {count === 'Lectures' ? 'Attendance' : 'Practical Attendance'}:{' '}
              <span className="tabular-nums">{g.pooledPercentage === null ? '—' : `${roundPct(g.pooledPercentage, 2)}%`}</span>
            </p>
          </div>
        );
      })}
      {fixing && <FixTotalsModal subject={fixing} includeOD={includeOD} d={d} onClose={() => setFixing(null)} />}
    </div>
  );
}

/** Lets the person type what the university shows (or add a left-out / extra class); the difference is stored as a correction. */
function FixTotalsModal({ subject, includeOD, d, onClose }: { subject: SubjectConfig; includeOD: boolean; d: Data; onClose: () => void }) {
  // What the daily marks alone give, with no correction.
  const tracked = calculateSubjectStats(
    d.statLogs.filter((l) => l.subject_id === subject.id), subject.min_attendance_pct, subject.fos_buffer_pct,
    { includeOD, slotWeight: subject.slot_weight },
  );
  const curT = roundPct(tracked.totalConducted + (Number(subject.adj_conducted) || 0), 2);
  const curA = roundPct(tracked.attended + (Number(subject.adj_attended) || 0), 2);
  const [total, setTotal] = useState(String(curT));
  const [present, setPresent] = useState(String(curA));
  const [busy, setBusy] = useState(false);

  const T = Number(total), A = Number(present);
  const valid = total.trim() !== '' && present.trim() !== '' && Number.isFinite(T) && Number.isFinite(A) && T >= 0 && A >= 0 && A <= T;
  const adjT = valid ? roundPct(T - tracked.totalConducted, 2) : 0;
  const adjA = valid ? roundPct(A - tracked.attended, 2) : 0;
  const hasAdj = !!(Number(subject.adj_conducted) || Number(subject.adj_attended));
  const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

  const bump = (dT: number, dA: number) => {
    const t = Math.max(0, (Number.isFinite(T) ? T : 0) + dT);
    const a = Math.min(t, Math.max(0, (Number.isFinite(A) ? A : 0) + dA));
    setTotal(String(t)); setPresent(String(a));
  };
  const save = async (c: number, a: number) => {
    if (!subject.id) return;
    setBusy(true); await d.adjustSubject(subject.id, c, a); onClose();
  };

  const quick = 'flex flex-1 items-center justify-center gap-1 rounded-xl border border-line bg-surface px-2 py-2 text-xs font-medium hover:bg-subtle';
  return (
    <Modal title={`Fix totals: ${subject.name}`} onClose={busy ? () => {} : onClose}>
      <div className="space-y-4">
        <p className="text-sm text-muted">
          Your daily marks give <b className="text-fg">{num(tracked.attended)}</b> present out of <b className="text-fg">{num(tracked.totalConducted)}</b>.
          Type what the university shows and BunkSafe keeps the difference as a correction. Your daily marks are not changed.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-sm"><span className="font-medium">Total classes</span>
            <input className={inputCls} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />
          </label>
          <label className="space-y-1 text-sm"><span className="font-medium">Present</span>
            <input className={inputCls} inputMode="decimal" value={present} onChange={(e) => setPresent(e.target.value)} />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={quick} onClick={() => bump(1, 1)}><Plus size={14} /> Class I attended</button>
          <button type="button" className={quick} onClick={() => bump(1, 0)}><Plus size={14} /> Class I missed</button>
          <button type="button" className={quick} onClick={() => bump(-1, Number.isFinite(T) && Number.isFinite(A) && A >= T ? -1 : 0)}><Minus size={14} /> Remove a class</button>
        </div>
        <p role="status" className="rounded-lg bg-subtle p-3 text-sm">
          {!valid
            ? <span className="text-rose-600 dark:text-rose-400">Present can't be more than the total, and both must be 0 or higher.</span>
            : <>Result: <b>{T === 0 ? '—' : `${roundPct((A / T) * 100, 2)}%`}</b> ({num(A)} of {num(T)}). Correction on top of your marks: <b>{signed(adjT)}</b> classes, <b>{signed(adjA)}</b> present.</>}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <button className={btnGhost} onClick={onClose} disabled={busy}>Cancel</button>
          {hasAdj && <button className={btnGhost} disabled={busy} onClick={() => void save(0, 0)}>Remove correction</button>}
          <button className={btnPrimary} disabled={!valid || busy} onClick={() => void save(adjT, adjA)}>Save</button>
        </div>
      </div>
    </Modal>
  );
}
