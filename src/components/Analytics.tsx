import { useMemo, useState } from 'react';
import {
  calculateOverallStats,
  roundPct,
  type GroupStats,
  type SubjectStats,
} from '../lib/attendanceEngine';
import type { Data } from '../hooks/useAttendance';
import { UniversityTable } from './AttendanceTable';
import { QuickTips, Ring, card, fmt } from './ui';

const BAR: Record<SubjectStats['status'], string> = {
  SAFE: 'bg-emerald-500',
  WARNING_FOS: 'bg-amber-500',
  CRITICAL: 'bg-rose-500',
};
const RING: Record<SubjectStats['status'], string> = {
  SAFE: 'stroke-emerald-500',
  WARNING_FOS: 'stroke-amber-500',
  CRITICAL: 'stroke-rose-500',
};

export default function Analytics({ d }: { d: Data }) {
  const [includeOD, setIncludeOD] = useState(false);
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const stats = useMemo(
    () => calculateOverallStats(
      d.subjects.map((s) => ({ subject: s, logs: d.statLogs.filter((l) => l.subject_id === s.id) })),
      includeOD,
    ),
    [d.subjects, d.statLogs, includeOD],
  );

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold tracking-tight">Analytics</h1>
        <label className="flex cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-muted">
          <input type="checkbox" className="accent-green-600" checked={includeOD} onChange={(e) => setIncludeOD(e.target.checked)} />
          Count OD as attended
        </label>
      </div>

      <div role="tablist" aria-label="Analytics view" className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface p-1 text-sm font-medium">
        {(['cards', 'table'] as const).map((v) => (
          <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
            className={`rounded-lg py-1.5 transition ${view === v ? 'bg-brand-soft text-brand' : 'text-muted hover:text-fg'}`}>
            {v === 'cards' ? 'Cards' : 'University table'}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2 [&>*]:min-w-0">
        <Summary label="Theory" g={stats.theory} />
        <Summary label="Practical" g={stats.practical} />
        <Summary label="Combined" g={stats.overall} />
      </div>

      {stats.perSubject.length === 0 && <p className="text-center text-sm text-muted">No subjects yet.</p>}

      {view === 'table' && stats.perSubject.length > 0 && (
        <UniversityTable rows={stats.perSubject} theory={stats.theory} practical={stats.practical} includeOD={includeOD} d={d} />
      )}

      <div className={`grid grid-cols-1 gap-3 md:grid-cols-2 ${view === 'table' ? 'hidden' : ''}`}>
      {stats.perSubject.map(({ subject, stats: s }) => (
        <div key={subject.id} className={`${card} min-w-0`}>
          <div className="mb-3 flex items-center gap-3">
            <Ring value={s.hasData ? s.currentPercentage : 0} size={52} stroke={6} color={RING[s.status]}>
              <span className="text-[11px] font-bold">{s.hasData ? `${roundPct(s.currentPercentage, 0)}%` : '—'}</span>
            </Ring>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 break-words font-semibold leading-snug">{subject.name}</p>
              <p className="text-xs capitalize text-muted">
                {subject.category} · {s.attended}/{s.totalConducted} attended
              </p>
              {subject.exclude_from_total && <span className="mt-1 inline-block rounded-full bg-subtle px-2 py-0.5 text-[10px] font-medium text-muted">Not in total</span>}
            </div>
            <p className="shrink-0 text-lg font-bold tabular-nums">{s.hasData ? `${roundPct(s.currentPercentage, 1)}%` : '—'}</p>
          </div>

          {/* Progress bar with Minimum and FoS markers */}
          <div className="relative h-2.5 rounded-full bg-subtle">
            <div className={`h-full rounded-full transition-[width] duration-700 ${BAR[s.status]}`} style={{ width: `${s.hasData ? s.currentPercentage : 0}%` }} />
            <span className="absolute -top-1 h-4.5 w-0.5 rounded bg-fg" style={{ left: `${s.minPct}%` }} title={`Minimum ${s.minPct}%`} />
            <span className="absolute -top-1 h-4.5 w-0.5 rounded bg-brand" style={{ left: `${s.targetWithFoS}%` }} title={`FoS ${s.targetWithFoS}%`} />
          </div>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
            <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-0.5 bg-fg" /> Min {s.minPct}%</span>
            <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-0.5 bg-brand" /> FoS {s.targetWithFoS}%</span>
          </div>

          <div className="mt-3"><StatusBadge s={s} /></div>
        </div>
      ))}
      </div>

      <QuickTips />
    </section>
  );
}

function Summary({ label, g }: { label: string; g: GroupStats }) {
  return (
    <div className={`${card} text-center !p-3`}>
      <p className="text-xs text-muted">{label}</p>
      <p className="bg-gradient-to-br from-emerald-400 to-green-600 bg-clip-text text-lg font-bold text-transparent sm:text-xl">
        {g.pooledPercentage === null ? '—' : `${roundPct(g.pooledPercentage, 1)}%`}
      </p>
      <p className="text-[11px] text-muted">{g.subjectCount} subject{g.subjectCount === 1 ? '' : 's'}</p>
    </div>
  );
}

function StatusBadge({ s }: { s: SubjectStats }) {
  const pill = 'inline-block rounded-full px-3 py-1 text-xs font-semibold';
  const note = 'text-xs text-muted';
  if (!s.hasData) return <span className={`${pill} bg-subtle text-muted`}>No classes yet</span>;
  if (s.status === 'SAFE')
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${pill} bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300`}>Safe skips left: {fmt(s.safeSkipsRemaining)}</span>
        <span className={note}>{fmt(s.hardSkipsRemaining)} before dropping under {s.minPct}%</span>
      </div>
    );
  if (s.status === 'WARNING_FOS')
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${pill} bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300`}>Classes needed: {fmt(s.classesNeededForFoS)} (to FoS)</span>
        <span className={note}>Hard skips left: {fmt(s.hardSkipsRemaining)}</span>
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={`${pill} bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300`}>Classes needed: {fmt(s.classesNeededForMin)} (to minimum)</span>
      <span className={note}>{fmt(s.classesNeededForFoS)} to reach FoS</span>
    </div>
  );
}
