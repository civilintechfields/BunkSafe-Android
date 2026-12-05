import { useMemo, useRef, useState } from 'react';
import { CalendarPlus, DatabaseBackup, FileDown, FileSpreadsheet, FileText, Loader2, Upload } from 'lucide-react';
import { toISODate } from '../lib/attendanceEngine';
import type { Data } from '../hooks/useAttendance';
import { buildBackup, parseBackup, type BackupData } from '../lib/backup';
import { recordsCsv, slug, timetableIcs, type ExportInput } from '../lib/exportData';
import { saveFile } from '../lib/saveFile';
import { Modal, btnDanger, btnGhost, btnPrimary, card, inputCls } from './ui';

type Key = 'pdf' | 'csv' | 'ics' | 'backup' | 'restore';

/** Settings card: reports, calendar file, and full backup / restore. */
export default function DataTools({ d }: { d: Data }) {
  const [busy, setBusy] = useState<Key | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [icsOpen, setIcsOpen] = useState(false);
  const [pending, setPending] = useState<BackupData | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const input: ExportInput = useMemo(() => ({
    semesterName: d.semester?.name ?? 'Semester',
    subjects: d.subjects, slots: d.slots, logs: d.logs, events: d.events, holidays: d.holidays, weekdayRules: d.weekdayRules, dateOverrides: d.dateOverrides,
  }), [d.semester, d.subjects, d.slots, d.logs, d.events, d.holidays, d.weekdayRules, d.dateOverrides]);
  const stamp = toISODate(new Date());
  const base = `BunkSafe-${slug(input.semesterName)}`;

  const run = async (key: Key, job: () => Promise<string>) => {
    setBusy(key); setMsg(null);
    try { setMsg({ text: await job() }); }
    catch (e) { setMsg({ text: `Something went wrong: ${(e as Error).message ?? e}`, bad: true }); }
    finally { setBusy(null); }
  };

  const pdf = () => run('pdf', async () => {
    const { buildPdf } = await import('../lib/pdfReport');
    return saveFile(`${base}-report-${stamp}.pdf`, 'application/pdf', await buildPdf(input));
  });
  const csv = () => run('csv', () => saveFile(`${base}-records-${stamp}.csv`, 'text/csv', recordsCsv(input)));
  const backup = () => run('backup', () =>
    saveFile(`${base}-backup-${stamp}.json`, 'application/json', JSON.stringify(buildBackup({ ...input, semester: d.semester }), null, 2)));

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setMsg(null);
    if (f.size > 20 * 1024 * 1024) { setMsg({ text: 'That file is too large to be a BunkSafe backup.', bad: true }); return; }
    const r = parseBackup(await f.text());
    if (r.ok) setPending(r.data); else setMsg({ text: r.error, bad: true });
    if (fileRef.current) fileRef.current.value = '';
  };

  const empty = !d.subjects.length;
  const Btn = ({ k, onClick, Icon, children, off }: { k: Key; onClick: () => void; Icon: typeof FileText; children: string; off?: boolean }) => (
    <button className={`${btnGhost} justify-start`} onClick={onClick} disabled={busy !== null || off}>
      {busy === k ? <Loader2 size={16} className="animate-spin" /> : <Icon size={16} />}{children}
    </button>
  );

  return (
    <div className={`${card} space-y-4`}>
      <h2 className="flex items-center gap-2 text-sm font-semibold"><FileDown size={16} /> Export &amp; backup</h2>

      <div>
        <p className="mb-2 text-xs font-medium text-muted">Reports for {d.semester?.name}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Btn k="pdf" Icon={FileText} onClick={pdf} off={empty}>PDF report</Btn>
          <Btn k="csv" Icon={FileSpreadsheet} onClick={csv} off={!d.logs.length}>CSV of all records</Btn>
          <button className={`${btnGhost} justify-start sm:col-span-2`} onClick={() => setIcsOpen(true)} disabled={busy !== null || !d.slots.length}>
            <CalendarPlus size={16} /> Timetable to calendar (.ics)
          </button>
        </div>
      </div>

      <div className="border-t border-line pt-3">
        <p className="mb-2 text-xs font-medium text-muted">Backup</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Btn k="backup" Icon={DatabaseBackup} onClick={backup} off={!d.semester}>Save a backup</Btn>
          <Btn k="restore" Icon={Upload} onClick={() => fileRef.current?.click()} off={!d.semester}>Restore from backup</Btn>
        </div>
        <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} aria-label="Backup file" />
        <p className="mt-2 text-xs text-muted">
          A backup holds this semester's subjects, timetable, day rules and every attendance record. Restoring replaces what is in the current semester.
        </p>
      </div>

      {msg && <p role="status" className={`text-xs ${msg.bad ? 'text-rose-600 dark:text-rose-400' : 'text-muted'}`}>{msg.text}</p>}

      {icsOpen && <IcsModal input={input} fileName={`${base}-timetable.ics`} onClose={() => setIcsOpen(false)} onDone={(t) => setMsg({ text: t })} />}
      {pending && (
        <RestoreModal data={pending} d={d} onClose={() => setPending(null)}
          onDone={(text, bad) => { setPending(null); setMsg({ text, bad }); }} />
      )}
    </div>
  );
}

function IcsModal({ input, fileName, onClose, onDone }: {
  input: ExportInput; fileName: string; onClose: () => void; onDone: (t: string) => void;
}) {
  const now = new Date();
  const [duration, setDuration] = useState(50);
  const [until, setUntil] = useState(() => toISODate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 140)));
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { onDone(await saveFile(fileName, 'text/calendar', timetableIcs(input, { durationMin: duration, untilIso: until || null }))); }
    catch (e) { onDone(`Could not create the file: ${(e as Error).message ?? e}`); }
    onClose();
  };
  return (
    <Modal title="Timetable to calendar" onClose={onClose}>
      <div className="space-y-3">
        <p className="text-sm text-muted">
          Creates a weekly repeating event for every class. Open the file to add it to Google Calendar, or import it at calendar.google.com. Your timetable only gives start times, so choose how long a class lasts.
        </p>
        <label className="block text-sm font-medium">Length of one class
          <select className={`${inputCls} mt-1`} value={duration} onChange={(e) => setDuration(+e.target.value)}>
            {[45, 50, 55, 60, 90].map((m) => <option key={m} value={m}>{m} minutes</option>)}
          </select>
          <span className="mt-1 block text-xs font-normal text-muted">Labs that count as 2 classes get double.</span>
        </label>
        <label className="block text-sm font-medium">Repeat until
          <input type="date" className={`${inputCls} mt-1`} value={until} min={toISODate(now)} onChange={(e) => setUntil(e.target.value)} />
        </label>
        <button className={`${btnPrimary} w-full`} onClick={go} disabled={busy}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <CalendarPlus size={16} />} Create calendar file
        </button>
      </div>
    </Modal>
  );
}

function RestoreModal({ data, d, onClose, onDone }: {
  data: BackupData; d: Data; onClose: () => void; onDone: (text: string, bad?: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const when = data.exportedAt ? new Date(data.exportedAt).toLocaleString() : 'unknown date';
  const go = async () => {
    setBusy(true);
    const ok = await d.restoreBackup(data);
    onDone(ok ? `Restored "${data.semester.name}".` : 'The restore did not finish. Your data was reloaded from the server.', !ok);
  };
  return (
    <Modal title="Restore this backup?" onClose={onClose}>
      <div className="space-y-3">
        <p className="text-sm">
          <b>{data.semester.name}</b> <span className="text-muted">(saved {when})</span>
        </p>
        <ul className="grid grid-cols-2 gap-2 text-sm">
          {[['Subjects', data.subjects.length], ['Timetable slots', data.slots.length], ['Attendance records', data.logs.length], ['Events', data.events.length], ['Day rules', data.weekdayRules.length + data.dateOverrides.length]].map(([k, v]) => (
            <li key={k as string} className="rounded-xl border border-line bg-subtle p-2.5"><span className="block text-xs text-muted">{k}</span><b className="tabular-nums">{v}</b></li>
          ))}
        </ul>
        <p className="rounded-xl bg-rose-50 p-3 text-xs text-rose-900 dark:bg-rose-500/10 dark:text-rose-200">
          This <b>replaces</b> everything in your current semester ({d.subjects.length} subjects, {d.logs.length} records). Save a backup first if you may want it back.
        </p>
        <div className="flex justify-end gap-2">
          <button className={btnGhost} onClick={onClose} disabled={busy}>Cancel</button>
          <button className={btnDanger} onClick={go} disabled={busy}>
            {busy && <Loader2 size={16} className="animate-spin" />} Replace and restore
          </button>
        </div>
      </div>
    </Modal>
  );
}
