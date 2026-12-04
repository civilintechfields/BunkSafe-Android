import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Lightbulb, Moon, ShieldCheck, Sun, X, type LucideIcon } from 'lucide-react';
import { useTheme } from '../lib/theme';

export const inputCls =
  'w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-sm text-fg placeholder:text-muted/70 focus:border-brand-solid focus:outline-none focus:ring-2 focus:ring-brand-solid/30';
const btn =
  'inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2.5 text-sm font-medium transition active:scale-95 disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-solid';
export const btnPrimary = `${btn} bg-brand-solid text-white shadow-sm shadow-green-600/20 hover:bg-green-500`;
export const btnGhost = `${btn} border border-line bg-surface text-fg hover:bg-subtle`;
export const btnDanger = `${btn} bg-rose-600 text-white hover:bg-rose-500`;
export const card = 'rounded-2xl border border-line bg-surface p-4 shadow-sm sm:p-5';

/** Number for display: Infinity -> "∞". */
export const fmt = (n: number) => (Number.isFinite(n) ? String(n) : '∞');

/** Quick light/dark flip for headers. */
export function ThemeToggle() {
  const { resolved, setMode } = useTheme();
  const dark = resolved === 'dark';
  return (
    <button
      onClick={() => setMode(dark ? 'light' : 'dark')}
      aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
      className="rounded-full border border-line bg-surface p-2 text-muted transition hover:text-fg active:scale-90"
    >
      {dark ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  );
}

/** Circular progress. `value` is 0-100. */
export function Ring({ value, size = 64, stroke = 7, color = 'stroke-brand-solid', children }: {
  value: number; size?: number; stroke?: number; color?: string; children?: ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-subtle" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round"
          className={`${color} transition-[stroke-dashoffset] duration-700`}
          strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center text-center">{children}</div>
    </div>
  );
}

/** Bottom sheet on mobile, centered dialog on larger screens. */
/**
 * Centred dialog. It is rendered straight into <body> (a portal) on purpose: tab content sits inside
 * an animated wrapper, and a `fixed` element inside a transformed/animated ancestor is positioned
 * against THAT, not the screen. That made dialogs appear far down the page, under the header and
 * bottom bar. In <body> it always covers the whole screen, whatever the page is doing.
 */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    // lock the page behind the dialog, and let Esc / the Android back gesture's key event close it
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-sm sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog" aria-modal="true" aria-label={title}
        className={`anim-sheet max-h-full w-full overflow-y-auto overscroll-contain rounded-3xl border border-line bg-surface p-5 text-fg shadow-2xl ${wide ? 'max-w-xl' : 'max-w-md'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-muted hover:bg-subtle">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Big centred page title, like a landing hero. */
export function PageHero({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="px-2 py-3 text-center">
      <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{title}</h1>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted">{subtitle}</p>
    </div>
  );
}

const TONE = {
  good: 'text-emerald-600 dark:text-emerald-400',
  warn: 'text-amber-600 dark:text-amber-400',
  bad: 'text-rose-600 dark:text-rose-400',
  neutral: 'text-fg',
} as const;

/** Small headline-number card: label + icon, big value, caption. */
export function StatCard({ label, value, caption, Icon, tone = 'neutral' }: {
  label: string; value: string; caption: string; Icon: LucideIcon; tone?: keyof typeof TONE;
}) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-3.5 shadow-sm sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted">{label}</p>
        <span className="rounded-lg border border-line bg-subtle p-1.5 text-muted"><Icon size={14} /></span>
      </div>
      <p className={`mt-2 text-2xl font-bold tabular-nums sm:text-3xl ${TONE[tone]}`}>{value}</p>
      <p className="mt-0.5 truncate text-[11px] text-muted">{caption}</p>
    </div>
  );
}

/** Titled panel with an icon, optional right-hand slot. */
export function SectionCard({ title, Icon, right, children }: { title: string; Icon: LucideIcon; right?: ReactNode; children: ReactNode }) {
  return (
    <section className={card}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Icon size={16} className="text-brand" />{title}
        </h2>
        {right}
      </div>
      {children}
    </section>
  );
}

const TIPS: { Icon: LucideIcon; text: string; tone: string }[] = [
  { Icon: ShieldCheck, text: 'Keep attendance above 80% for emergencies', tone: 'text-emerald-500' },
  { Icon: AlertTriangle, text: '75–80% is the danger zone for attendance', tone: 'text-amber-500' },
  { Icon: AlertTriangle, text: 'Below your minimum may affect exam eligibility', tone: 'text-rose-500' },
  { Icon: Lightbulb, text: 'Labs and practicals are hard to make up. Protect them first', tone: 'text-sky-500' },
  { Icon: Lightbulb, text: 'Mark attendance daily so your numbers stay accurate', tone: 'text-sky-500' },
  { Icon: ShieldCheck, text: 'The FoS buffer is your safety margin above the minimum', tone: 'text-emerald-500' },
];

export function QuickTips() {
  return (
    <SectionCard title="Quick tips" Icon={Lightbulb}>
      <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        {TIPS.map(({ Icon, text, tone }) => (
          <li key={text} className="flex items-start gap-2 text-xs text-muted">
            <Icon size={14} className={`mt-0.5 shrink-0 ${tone}`} />{text}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
