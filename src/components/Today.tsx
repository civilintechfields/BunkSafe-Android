import { useMemo } from 'react';
import { AlertTriangle, CalendarCheck, ListChecks, Percent, ShieldCheck } from 'lucide-react';
import { calculateOverallStats, getDailyScheduleWithOverrides, roundPct, toISODate } from '../lib/attendanceEngine';
import type { Data } from '../hooks/useAttendance';
import { resolveFollow } from '../lib/dayRules';
import { dayOptions } from '../lib/customEvents';
import { DayEditor } from './DayParts';
import { PageHero, QuickTips, SectionCard, StatCard } from './ui';

export default function Today({ d, goTo }: { d: Data; goTo: (t: 'analytics' | 'timetable') => void }) {
  const today = toISODate(new Date());
  const follow = useMemo(() => resolveFollow(today, d.weekdayRules, d.dateOverrides), [today, d.weekdayRules, d.dateOverrides]);
  const schedule = useMemo(
    () => getDailyScheduleWithOverrides(today, d.slots, d.logs, dayOptions(today, follow, d.events, d.holidays)),
    [today, d.slots, d.logs, follow, d.events, d.holidays],
  );
  const stats = useMemo(
    () => calculateOverallStats(
      d.subjects.map((s) => ({ subject: s, logs: d.statLogs.filter((l) => l.subject_id === s.id) })),
      false,
    ),
    [d.subjects, d.statLogs],
  );
  // on a holiday, classes you did not mark are skipped rather than "unmarked"
  const unmarked = schedule.entries.filter((e) => e.status === 'unmarked' && !e.isCancelled);
  const total = schedule.entries.filter((e) => !(e.status === 'unmarked' && e.isCancelled)).length;
  const marked = total - unmarked.length;
  const atRisk = stats.perSubject.filter((x) => x.stats.hasData && x.stats.status !== 'SAFE');
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  // headline numbers
  const overall = stats.overall.pooledPercentage;
  const safeBunks = stats.perSubject.reduce(
    (n, x) => (x.stats.hasData && x.stats.status === 'SAFE' && Number.isFinite(x.stats.safeSkipsRemaining) ? n + x.stats.safeSkipsRemaining : n), 0);
  const anyCritical = atRisk.some((x) => x.stats.status === 'CRITICAL');
  const lowestMin = d.subjects.length ? Math.min(...d.subjects.map((x) => x.min_attendance_pct)) : 75;
  const hasAnyData = stats.perSubject.some((x) => x.stats.hasData);

  return (
    <section className="space-y-5">
      <PageHero title="Your Attendance Dashboard" subtitle="Track classes, see how many you can safely skip, and stay above the line." />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Attendance" Icon={Percent}
          value={overall === null ? '—' : `${roundPct(overall, 1)}%`}
          caption={`${stats.overall.subjectCount} subject${stats.overall.subjectCount === 1 ? '' : 's'}`}
          tone={overall === null ? 'neutral' : overall < lowestMin ? 'bad' : atRisk.length ? 'warn' : 'good'} />
        <StatCard label="Safe bunks" Icon={ShieldCheck}
          value={hasAnyData ? String(safeBunks) : '—'}
          caption={hasAnyData ? (safeBunks ? 'across safe subjects' : 'No bunks safe') : 'No data yet'}
          tone={hasAnyData ? (safeBunks ? 'good' : 'warn') : 'neutral'} />
        <StatCard label="Today" Icon={CalendarCheck}
          value={`${marked}/${total}`}
          caption={total === 0 ? 'No classes' : unmarked.length ? `${unmarked.length} to mark` : 'All marked'}
          tone={total > 0 && !unmarked.length ? 'good' : 'neutral'} />
        <StatCard label="Needs attention" Icon={AlertTriangle}
          value={String(atRisk.length)}
          caption={atRisk.length ? 'below target' : hasAnyData ? 'all subjects safe' : 'No data yet'}
          tone={anyCritical ? 'bad' : atRisk.length ? 'warn' : hasAnyData ? 'good' : 'neutral'} />
      </div>

      {atRisk.length > 0 && (
        <button onClick={() => goTo('analytics')}
          className="flex w-full items-start gap-3 rounded-2xl border border-amber-300/60 bg-amber-50 p-3.5 text-left dark:border-amber-500/30 dark:bg-amber-500/10">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="text-sm text-amber-900 dark:text-amber-200">
            <b>{atRisk.length} subject{atRisk.length > 1 ? 's' : ''} need attention</b>
            <span className="block text-xs opacity-80">
              {atRisk.slice(0, 3).map((x) => `${x.subject.name} ${roundPct(x.stats.currentPercentage, 1)}%`).join(' · ')}
              {atRisk.length > 3 && ` · +${atRisk.length - 3} more`}
            </span>
          </span>
        </button>
      )}

      <SectionCard title="Today's classes" Icon={ListChecks}
        right={<span className="text-xs text-muted">{greeting} · {new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</span>}>
        <DayEditor d={d} date={today} stats={stats} goTo={goTo} />
      </SectionCard>

      <QuickTips />

    </section>
  );
}
