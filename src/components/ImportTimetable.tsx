import { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, ImageUp, Loader2, Trash2 } from 'lucide-react';
import type { Data, ImportResult } from '../hooks/useAttendance';
import type { SubjectCategory } from '../lib/attendanceEngine';
import { parseTimetableImage } from '../lib/timetableImport';
import { Modal, btnGhost, btnPrimary, inputCls } from './ui';

const DAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];

interface RSubject { id: number; name: string; category: SubjectCategory }
interface RSlot { id: number; day: number; time: string; subjectId: number }
type Step = 'pick' | 'reading' | 'review' | 'done';

export default function ImportTimetable({ d, onClose }: { d: Data; onClose: () => void }) {
  const [step, setStep] = useState<Step>('pick');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  const [subjects, setSubjects] = useState<RSubject[]>([]);
  const [slots, setSlots] = useState<RSlot[]>([]);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ pct: 0, label: 'Preparing…' });
  const [result, setResult] = useState<ImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const existing = new Set(d.subjects.map((s) => s.name.trim().toLowerCase()));

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('Please choose an image file (JPG, PNG, WebP).'); return; }
    setError('');
    setPreview(URL.createObjectURL(file));
    setProgress({ pct: 0, label: 'Preparing…' });
    setStep('reading');
    try {
      const parsed = await parseTimetableImage(file, (pct, label) => setProgress({ pct, label }));
      const subs = parsed.subjects.map((s, i) => ({ id: i, ...s }));
      const idOf = (name: string) => subs.find((s) => s.name === name)?.id;
      setSubjects(subs);
      setSlots(parsed.slots.flatMap((s, i) => {
        const subjectId = idOf(s.subject);
        return subjectId === undefined ? [] : [{ id: i, day: s.day_of_week, time: s.start_time, subjectId }];
      }));
      setStep('review');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong reading the image.');
      setStep('pick');
    }
  };

  const removeSubject = (id: number) => {
    setSubjects((p) => p.filter((s) => s.id !== id));
    setSlots((p) => p.filter((s) => s.subjectId !== id));
  };

  const nameClash = subjects.some((s) => !s.name.trim());
  const slotClash = new Set<string>();
  const seen = new Set<string>();
  slots.forEach((s) => { const k = `${s.day}|${s.time}`; if (seen.has(k)) slotClash.add(k); seen.add(k); });
  const valid = slots.length > 0 && !nameClash && slots.every((s) => /^\d{2}:\d{2}$/.test(s.time));
  const dupCount = slotClash.size;

  const doImport = async () => {
    setBusy(true);
    const nameOf = (id: number) => subjects.find((s) => s.id === id)!.name.trim();
    const res = await d.importTimetable({
      subjects: [...new Map(subjects.map((s) => [s.name.trim().toLowerCase(), { name: s.name.trim(), category: s.category }])).values()],
      slots: slots.map((s) => ({ day_of_week: s.day, start_time: s.time, subject: nameOf(s.subjectId) })),
      replaceSlots: replace,
    });
    setBusy(false);
    if (res) { setResult(res); setStep('done'); }
  };

  return (
    <Modal title="Import timetable from image" onClose={onClose} wide>
      {step === 'pick' && (
        <div className="space-y-3">
          <p className="text-sm text-muted">
            Upload a clear, straight-on photo or screenshot of your weekly timetable. You'll be able to review and fix everything before it's saved.
          </p>
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { void handleFile(e.target.files?.[0]); e.target.value = ''; }} />
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); void handleFile(e.dataTransfer.files?.[0]); }}
            className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-line bg-subtle/50 px-4 py-8 text-center"
          >
            <ImageUp size={32} className="text-brand" />
            <p className="text-sm text-muted">Drag an image here, or</p>
            <div className="flex flex-wrap justify-center gap-2">
              <button className={btnPrimary} onClick={() => fileRef.current?.click()}><ImageUp size={16} /> Choose image</button>
              <button className={btnGhost} onClick={() => { if (fileRef.current) { fileRef.current.setAttribute('capture', 'environment'); fileRef.current.click(); fileRef.current.removeAttribute('capture'); } }}>
                <Camera size={16} /> Take photo
              </button>
            </div>
          </div>
          {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <p className="text-xs text-muted">Your image is read on this device and is never uploaded. Works best with a straight-on, sharp photo or screenshot.</p>
        </div>
      )}

      {step === 'reading' && (
        <div className="flex flex-col items-center gap-4 py-6 text-center">
          {preview && <img src={preview} alt="Your timetable" className="max-h-40 rounded-xl border border-line object-contain" />}
          <div className="w-full max-w-xs">
            <div className="h-2 overflow-hidden rounded-full bg-subtle">
              <div className="h-full rounded-full bg-brand-solid transition-[width] duration-300" style={{ width: `${Math.max(4, progress.pct)}%` }} />
            </div>
            <p className="mt-2 flex items-center justify-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" /> {progress.label}</p>
          </div>
          <p className="text-xs text-muted">Usually 5–20 seconds. The first time also downloads about 10 MB of language data.</p>
        </div>
      )}

      {step === 'review' && (
        <div className="space-y-5">
          <p className="text-sm text-muted">
            Found <b className="text-fg">{subjects.length} subjects</b> and <b className="text-fg">{slots.length} classes</b>. AI can misread handwriting or blurry text, so check the details.
          </p>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Subjects</h3>
            {subjects.map((s) => (
              <div key={s.id} className="flex items-center gap-2">
                <input className={inputCls} value={s.name} aria-label="Subject name"
                  onChange={(e) => setSubjects((p) => p.map((x) => (x.id === s.id ? { ...x, name: e.target.value } : x)))} />
                <select className={`${inputCls} w-28! shrink-0`} value={s.category} aria-label="Category"
                  onChange={(e) => setSubjects((p) => p.map((x) => (x.id === s.id ? { ...x, category: e.target.value as SubjectCategory } : x)))}>
                  <option value="theory">Theory</option>
                  <option value="practical">Practical</option>
                </select>
                {existing.has(s.name.trim().toLowerCase()) && (
                  <span className="shrink-0 rounded-full bg-subtle px-2 py-0.5 text-[10px] font-medium text-muted">exists</span>
                )}
                <button aria-label="Remove subject" className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10" onClick={() => removeSubject(s.id)}>
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            {nameClash && <p className="text-xs text-rose-600 dark:text-rose-400">Subject names can't be empty.</p>}
            <p className="text-xs text-muted">Fix OCR typos by renaming. Subjects with the same name are merged when you import.</p>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold">Weekly classes</h3>
            {DAYS.map(([dow, label]) => {
              const rows = slots.filter((s) => s.day === dow).sort((a, b) => a.time.localeCompare(b.time));
              if (!rows.length) return null;
              return (
                <div key={dow} className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
                  {rows.map((s) => (
                    <div key={s.id} className="flex items-center gap-2">
                      <input type="time" className={`${inputCls} w-28! shrink-0 ${slotClash.has(`${s.day}|${s.time}`) ? 'border-rose-500!' : ''}`} value={s.time} aria-label="Start time"
                        onChange={(e) => setSlots((p) => p.map((x) => (x.id === s.id ? { ...x, time: e.target.value } : x)))} />
                      <select className={inputCls} value={s.subjectId} aria-label="Subject"
                        onChange={(e) => setSlots((p) => p.map((x) => (x.id === s.id ? { ...x, subjectId: Number(e.target.value) } : x)))}>
                        {subjects.map((x) => <option key={x.id} value={x.id}>{x.name || '(unnamed)'}</option>)}
                      </select>
                      <button aria-label="Remove class" className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                        onClick={() => setSlots((p) => p.filter((x) => x.id !== s.id))}><Trash2 size={16} /></button>
                    </div>
                  ))}
                </div>
              );
            })}
            {dupCount > 0 && <p className="text-xs text-rose-600 dark:text-rose-400">Two classes share the same day and start time. Only one is allowed per slot.</p>}
          </div>

          {d.slots.length > 0 && (
            <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-line bg-subtle/50 p-3 text-sm">
              <input type="checkbox" className="mt-0.5 accent-green-600" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              <span>
                Replace my current weekly timetable
                <span className="block text-xs text-muted">
                  Off: new classes are added and any clashing slot keeps its current subject. Attendance history is never deleted.
                </span>
              </span>
            </label>
          )}

          {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <button className={btnGhost} onClick={() => { setStep('pick'); setError(''); }} disabled={busy}>Try another image</button>
            <button className={btnPrimary} disabled={!valid || busy} onClick={doImport}>
              {busy && <Loader2 size={16} className="animate-spin" />} Import {slots.length} classes
            </button>
          </div>
        </div>
      )}

      {step === 'done' && result && (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <CheckCircle2 size={40} className="text-emerald-500" />
          <p className="font-semibold">Timetable imported</p>
          <p className="text-sm text-muted">
            {result.slotsAdded} classes and {result.subjectsAdded} new subjects added
            {result.slotsSkipped > 0 && `; ${result.slotsSkipped} skipped because those slots were already taken`}.
          </p>
          <p className="text-xs text-muted">New subjects use 75% minimum and 5% FoS. Adjust them under Subjects.</p>
          <button className={btnPrimary} onClick={onClose}>Done</button>
        </div>
      )}
    </Modal>
  );
}
