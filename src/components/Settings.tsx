import { useState, type ReactNode } from 'react';
import { AlertTriangle, LogOut, Monitor, Moon, Sun, Trash2 } from 'lucide-react';
import { useTheme, type ThemeMode } from '../lib/theme';
import type { Data } from '../hooks/useAttendance';
import DataTools from './DataTools';
import { CURRENT_VERSION } from '../lib/nativeUpdate';
import { Modal, btnDanger, btnGhost, card, inputCls } from './ui';

const PHRASE = 'NEW SEM';
const DELETE_PHRASE = 'DELETE';
const THEMES: { id: ThemeMode; label: string; Icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', Icon: Sun },
  { id: 'dark', label: 'Dark', Icon: Moon },
  { id: 'system', label: 'System', Icon: Monitor },
];

export default function Settings({ d, email, extra }: { d: Data; email: string; extra?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [delOpen, setDelOpen] = useState(false);
  const { mode, setMode } = useTheme();
  return (
    <section className="space-y-5">
      <h1 className="text-xl font-bold tracking-tight">Settings</h1>

      <div className={`${card} space-y-3`}>
        <h2 className="text-sm font-semibold">Appearance</h2>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
          {THEMES.map(({ id, label, Icon }) => (
            <button key={id} role="radio" aria-checked={mode === id} onClick={() => setMode(id)}
              className={`flex flex-col items-center gap-1 rounded-xl border py-3 text-xs font-medium transition active:scale-95 ${
                mode === id ? 'border-brand-solid bg-brand-soft text-brand' : 'border-line text-muted hover:bg-subtle hover:text-fg'
              }`}>
              <Icon size={18} />{label}
            </button>
          ))}
        </div>
      </div>

      {extra}

      <DataTools d={d} />

      <div className={`${card} space-y-3`}>
        <h2 className="text-sm font-semibold">Account</h2>
        <p className="text-sm text-muted">Signed in as <b className="text-fg">{email}</b></p>
        <p className="text-sm text-muted">Active semester: <b className="text-fg">{d.semester?.name}</b></p>
        <button className={btnGhost} onClick={() => void d.signOut()}><LogOut size={16} /> Sign out</button>
        {CURRENT_VERSION && <p className="text-xs text-muted">BunkSafe version {CURRENT_VERSION}</p>}
      </div>

      <div className="space-y-3 rounded-2xl border-2 border-rose-300 bg-rose-50 p-4 dark:border-rose-500/40 dark:bg-rose-500/10">
        <h2 className="flex items-center gap-2 font-semibold text-rose-800 dark:text-rose-300"><AlertTriangle size={18} /> Danger zone</h2>
        <p className="text-sm text-rose-900/80 dark:text-rose-200/80">
          Archives <b>{d.semester?.name}</b> and starts an empty semester. Archived data is kept in the
          database, but it disappears from the app.
        </p>
        <button className={btnDanger} onClick={() => setOpen(true)}>Archive &amp; start new semester</button>
        <hr className="border-rose-300/60 dark:border-rose-500/30" />
        <p className="text-sm text-rose-900/80 dark:text-rose-200/80">
          Deletes your account and <b>all</b> of its data from the database. This cannot be undone.
        </p>
        <button className={btnDanger} onClick={() => setDelOpen(true)}><Trash2 size={16} /> Delete my account</button>
      </div>

      {open && <ArchiveModal d={d} onClose={() => setOpen(false)} />}
      {delOpen && <DeleteAccountModal email={email} onDelete={d.deleteAccount} onClose={() => setDelOpen(false)} />}
    </section>
  );
}

function ArchiveModal({ d, onClose }: { d: Data; onClose: () => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [name, setName] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <Modal title={step === 1 ? 'Archive this semester?' : 'Final confirmation'} onClose={onClose}>
      {step === 1 ? (
        <div className="space-y-3">
          <p className="text-sm text-muted">
            <b className="text-fg">{d.semester?.name}</b> will be archived. Your subjects, timetable and attendance will no longer
            appear, and you will start from a blank semester.
          </p>
          <label className="block text-sm font-medium">New semester name
            <input className={`${inputCls} mt-1`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Semester 2" />
          </label>
          <div className="flex justify-end gap-2">
            <button className={btnGhost} onClick={onClose}>Cancel</button>
            <button className={btnDanger} onClick={() => setStep(2)}>I understand, continue</button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted">Type <b className="font-mono text-fg">{PHRASE}</b> to confirm.</p>
          <input className={inputCls} value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus placeholder={PHRASE} />
          <div className="flex justify-end gap-2">
            <button className={btnGhost} onClick={() => setStep(1)}>Back</button>
            <button className={btnDanger} disabled={typed.trim() !== PHRASE || busy}
              onClick={async () => { setBusy(true); await d.archiveAndStartNew(name); onClose(); }}>
              Archive &amp; start new
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function DeleteAccountModal({ email, onDelete, onClose }: { email: string; onDelete: () => Promise<string | null>; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setErr(null);
    const e = await onDelete();
    if (e) { setErr(e); setBusy(false); } // on success the app signs out and this screen disappears
  };
  return (
    <Modal title="Delete your account?" onClose={busy ? () => {} : onClose}>
      <div className="space-y-3">
        <p className="text-sm text-muted">
          This permanently deletes <b className="text-fg">{email}</b> and <b className="text-fg">all of its data</b>: every
          semester (including archived ones), subjects, timetable, attendance, events and holidays. It cannot be undone.
          Export a backup first if you might want it.
        </p>
        <p className="text-sm text-muted">Type <b className="font-mono text-fg">{DELETE_PHRASE}</b> to confirm.</p>
        <input className={inputCls} value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus placeholder={DELETE_PHRASE} />
        {err && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{err}</p>}
        <div className="flex justify-end gap-2">
          <button className={btnGhost} onClick={onClose} disabled={busy}>Cancel</button>
          <button className={btnDanger} disabled={typed.trim() !== DELETE_PHRASE || busy} onClick={() => void go()}>
            {busy ? 'Deleting…' : 'Delete everything'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
