/**
 * holidays.ts: date-range holidays (exam week, vacation, Diwali break...).
 * A holiday never creates attendance records. The schedule engine just treats classes that are not
 * marked on those dates as cancelled (`options.holidays`), so nothing nags you and no percentage
 * moves. Anything you DID mark on a holiday stays exactly as you marked it.
 * Pure: no I/O, no framework imports.
 */
import { toISODate } from './attendanceEngine';

export interface Holiday {
  id: string;
  /** 'YYYY-MM-DD', inclusive */
  start_date: string;
  /** 'YYYY-MM-DD', inclusive. Equal to start_date for a single day. */
  end_date: string;
  label: string;
}
export type NewHoliday = Omit<Holiday, 'id'>;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (v: unknown): v is string => typeof v === 'string' && ISO.test(v.slice(0, 10));

export function normalizeHoliday(row: Record<string, unknown>): Holiday {
  const start = String(row.start_date).slice(0, 10);
  const end = String(row.end_date ?? row.start_date).slice(0, 10);
  return {
    id: String(row.id),
    start_date: start,
    end_date: end < start ? start : end,
    label: typeof row.label === 'string' ? row.label : '',
  };
}

/** The holiday covering `iso`, if any (the first one when ranges overlap). */
export const holidayOn = (holidays: ReadonlyArray<Holiday>, iso: string): Holiday | undefined => {
  const day = iso.slice(0, 10);
  return holidays.find((h) => day >= h.start_date && day <= h.end_date);
};

/** Number of calendar days in the range, inclusive. */
export function holidayDays(h: Pick<Holiday, 'start_date' | 'end_date'>): number {
  const a = new Date(+h.start_date.slice(0, 4), +h.start_date.slice(5, 7) - 1, +h.start_date.slice(8, 10));
  const b = new Date(+h.end_date.slice(0, 4), +h.end_date.slice(5, 7) - 1, +h.end_date.slice(8, 10));
  return Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1;
}

/** Longest range accepted in one go (a typo like year 2062 should not create a 36-year holiday). */
export const MAX_HOLIDAY_DAYS = 200;

export function validateHoliday(h: NewHoliday): string | null {
  if (!isIsoDate(h.start_date) || !isIsoDate(h.end_date)) return 'Pick both dates.';
  if (h.end_date < h.start_date) return 'The last day is before the first day.';
  if (holidayDays(h) > MAX_HOLIDAY_DAYS) return `A holiday can be at most ${MAX_HOLIDAY_DAYS} days.`;
  return null;
}

/** "5 Nov" or "5 to 9 Nov" or "28 Oct to 3 Nov", for lists. */
export function holidayRange(h: Pick<Holiday, 'start_date' | 'end_date'>): string {
  const fmt = (iso: string, withMonth: boolean) =>
    new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))
      .toLocaleDateString('en-IN', withMonth ? { day: 'numeric', month: 'short' } : { day: 'numeric' });
  if (h.start_date === h.end_date) return fmt(h.start_date, true);
  const sameMonth = h.start_date.slice(0, 7) === h.end_date.slice(0, 7);
  return `${fmt(h.start_date, !sameMonth)} to ${fmt(h.end_date, true)}`;
}

export const today = () => toISODate(new Date());
