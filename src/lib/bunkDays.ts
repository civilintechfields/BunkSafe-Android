/**
 * bunkDays.ts: "which upcoming days are the cheapest to skip?"
 * Pure. Every day is judged by replaying the real statistics engine (planLeave), so the verdicts
 * agree with the Analytics tab and the Leave planner.
 *
 *  - best        days where skipping ALL of that day's classes keeps every subject above its safety
 *                buffer, cheapest first (smallest total percentage lost).
 *  - caution     skipping would leave a subject inside its safety buffer (still above the minimum).
 *  - mustAttend  skipping would push a subject under its minimum.
 *  - together    how many of the best days you can take off in the SAME stretch before something
 *                breaks. Days are judged alone above, but their effects add up.
 */
import { toISODate } from './attendanceEngine';
import { DAY_NAMES } from './dayRules';
import { expandRange, planLeave, type Verdict } from './leavePlanner';
import type { SnapshotInput } from './notifyRules';

export interface BunkDaySubject { name: string; after: number; drop: number; status: 'SAFE' | 'WARNING_FOS' | 'CRITICAL'; classes: number }
export interface BunkDay {
  date: string;
  weekday: string;
  /** Classes you would miss (not yet marked, not cancelled). */
  classes: number;
  verdict: Verdict;
  /** Percentage points lost, summed over the affected subjects. The ranking key. */
  cost: number;
  /** Biggest single drop. */
  maxDrop: number;
  subjects: BunkDaySubject[];
  /** The subject that decides a caution / mustAttend verdict (the one closest to its limit). */
  limiting: string | null;
}
export interface BunkAdvice {
  best: BunkDay[];
  caution: BunkDay[];
  mustAttend: BunkDay[];
  together: { dates: string[]; classes: number };
}

const add = (iso: string, n: number) => {
  const d = new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n);
  return toISODate(d);
};
const round1 = (n: number) => Math.round(n * 10) / 10;

export function judgeDay(input: SnapshotInput, iso: string): BunkDay | null {
  const plan = planLeave(input, [iso], 'absent');
  if (plan.classes === 0) return null;
  const subjects: BunkDaySubject[] = [];
  let limiting: { name: string; margin: number } | null = null;
  for (const r of plan.rows) {
    if (!r.missed) continue;
    // A subject with no data yet has no meaningful percentage to lose.
    const drop = r.before.hasData ? Math.max(0, r.before.currentPercentage - r.after.currentPercentage) : 0;
    subjects.push({ name: r.name, after: round1(r.after.currentPercentage), drop: round1(drop), status: r.after.status, classes: r.missed });
    if (r.before.hasData) {
      const margin = r.after.currentPercentage - r.after.minPct;
      if (!limiting || margin < limiting.margin) limiting = { name: r.name, margin };
    }
  }
  const [y, m, d] = [+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)];
  return {
    date: iso, weekday: DAY_NAMES[new Date(y, m, d).getDay()], classes: plan.classes, verdict: plan.verdict,
    cost: round1(subjects.reduce((a, s) => a + s.drop, 0)), maxDrop: round1(Math.max(0, ...subjects.map((s) => s.drop))),
    subjects, limiting: limiting?.name ?? null,
  };
}

/** Looks at `horizon` days starting `fromIso` (inclusive). */
export function suggestBunkDays(input: SnapshotInput, fromIso: string, horizon = 21): BunkAdvice {
  const days = expandRange(fromIso, add(fromIso, horizon - 1))
    .map((iso) => judgeDay(input, iso))
    .filter((x): x is BunkDay => x !== null);

  const byCost = (a: BunkDay, b: BunkDay) => a.cost - b.cost || a.classes - b.classes || a.date.localeCompare(b.date);
  const best = days.filter((d) => d.verdict === 'safe').sort(byCost);
  const caution = days.filter((d) => d.verdict === 'caution').sort(byCost);
  const mustAttend = days.filter((d) => d.verdict === 'danger').sort((a, b) => a.date.localeCompare(b.date));

  // Greedy: add the cheapest days while the whole stretch stays safe.
  const picked: string[] = [];
  for (const d of best) {
    if (planLeave(input, [...picked, d.date], 'absent').verdict === 'safe') picked.push(d.date);
  }
  picked.sort();
  const togetherClasses = picked.length ? planLeave(input, picked, 'absent').classes : 0;
  return { best, caution, mustAttend, together: { dates: picked, classes: togetherClasses } };
}
