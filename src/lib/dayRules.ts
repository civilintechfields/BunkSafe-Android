/**
 * "This day runs another weekday's timetable" rules.
 *  - A weekday rule is recurring (every Saturday follows Monday).
 *  - A date override is one-off (2026-11-28 follows Friday) and beats the rule.
 */
export interface WeekdayRule { id: string; day_of_week: number; follows_dow: number }
export interface DateOverride { id: string; on_date: string; follows_dow: number }

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
/** Display order: Monday first. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export const weekdayOfISO = (iso: string): number => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
};

export interface ResolvedFollow {
  /** Weekday whose timetable the date runs, or null for "its own". */
  follows: number | null;
  source: 'date' | 'rule' | null;
}

export function resolveFollow(
  iso: string,
  rules: ReadonlyArray<WeekdayRule>,
  overrides: ReadonlyArray<DateOverride>,
): ResolvedFollow {
  const one = overrides.find((o) => o.on_date.slice(0, 10) === iso);
  if (one) return { follows: one.follows_dow, source: 'date' };
  const rule = rules.find((r) => r.day_of_week === weekdayOfISO(iso));
  if (rule) return { follows: rule.follows_dow, source: 'rule' };
  return { follows: null, source: null };
}

/** True when the date really runs a different weekday's timetable than its own. */
export const isSwapped = (iso: string, f: ResolvedFollow): boolean =>
  f.follows !== null && f.follows !== weekdayOfISO(iso);
