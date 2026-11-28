import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  BarChart3, CalendarCheck, CalendarDays, Eye, EyeOff, Loader2, ShieldCheck, Settings as Cog, X,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import { useAttendance } from './hooks/useAttendance';
import Today from './components/Today';
import Analytics from './components/Analytics';
import Manager from './components/Manager';
import Settings from './components/Settings';
import { ThemeToggle, btnPrimary, card, inputCls } from './components/ui';
import NotificationSettings, { NotifyWelcome } from './components/NotificationSettings';
import { useNotifier } from './hooks/useNotifier';
import { UpdateBanner, usePwaUpdate } from './lib/pwa';

type Tab = 'today' | 'analytics' | 'timetable' | 'settings';
const TABS = [
  { id: 'today', label: 'Today', Icon: CalendarCheck },
  { id: 'analytics', label: 'Analytics', Icon: BarChart3 },
  { id: 'timetable', label: 'Timetable', Icon: CalendarDays },
  { id: 'settings', label: 'Settings', Icon: Cog },
] as const;

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (session === undefined) return <Center><Loader2 className="animate-spin text-brand" /></Center>;
  return session ? <Dashboard session={session} /> : <Auth />;
}

function Logo({ size = 32 }: { size?: number }) {
  return (
    <span
      className="inline-flex items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-green-600 text-white shadow-md shadow-green-500/30"
      style={{ width: size, height: size }}
    >
      <ShieldCheck size={size * 0.58} />
    </span>
  );
}

function Dashboard({ session }: { session: Session }) {
  const [tab, setTab] = useState<Tab>('today');
  const d = useAttendance(session.user.id);
  const notifier = useNotifier(d);
  const pwa = usePwaUpdate();
  const [welcomeGone, setWelcomeGone] = useState(() => {
    try { return localStorage.getItem('bunksafe-notify-welcome') === '1'; } catch { return false; }
  });
  const dismissWelcome = () => {
    setWelcomeGone(true);
    try { localStorage.setItem('bunksafe-notify-welcome', '1'); } catch { /* ignore */ }
  };
  const showWelcome = !welcomeGone && notifier.ready && notifier.perm === 'default' && !d.loading;
  const checkUpdate = async () => {
    const r = await pwa.checkNow();
    return r === 'available' ? 'A new version is ready: use the Update Now banner.'
      : r === 'latest' ? "You're on the latest version." : 'Updates are not supported in this browser.';
  };

  return (
    <div className="min-h-screen pb-28 md:pb-10">
      <header className="sticky top-0 z-10 border-b border-line bg-app/80 backdrop-blur-lg">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Logo />
            <div className="leading-tight">
              <p className="text-sm font-bold tracking-tight">BunkSafe</p>
              <p className="text-[11px] text-muted">{d.semester?.name ?? '…'}</p>
            </div>
          </div>

          {/* desktop tabs */}
          <nav className="hidden items-center gap-1 rounded-full border border-line bg-surface p-1 md:flex" aria-label="Sections">
            {TABS.map(({ id, label, Icon }) => {
              const on = tab === id;
              return (
                <button key={id} onClick={() => setTab(id)} aria-current={on ? 'page' : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${on ? 'bg-brand-solid text-white shadow-sm' : 'text-muted hover:text-fg'}`}>
                  <Icon size={14} />{label}
                </button>
              );
            })}
          </nav>

          <ThemeToggle />
        </div>
      </header>

      {d.error && (
        <div role="alert" className="mx-auto mt-3 flex max-w-5xl items-start justify-between gap-2 rounded-xl bg-rose-100 p-3 text-sm text-rose-800 dark:bg-rose-500/15 dark:text-rose-300 sm:mx-4 lg:mx-auto">
          <span>{d.error}</span>
          <button onClick={d.clearError} aria-label="Dismiss"><X size={16} /></button>
        </div>
      )}

      {showWelcome && <NotifyWelcome n={notifier} onDismiss={dismissWelcome} />}

      <main className="mx-auto max-w-5xl px-4 py-5">
        {d.loading ? (
          <Center><Loader2 className="animate-spin text-brand" /></Center>
        ) : (
          <div key={tab} className="anim-rise">
            {tab === 'today' && <Today d={d} goTo={setTab} />}
            {tab === 'analytics' && <Analytics d={d} />}
            {tab === 'timetable' && <Manager d={d} />}
            {tab === 'settings' && (
              <Settings d={d} session={session}
                extra={<NotificationSettings n={notifier} onCheckUpdate={checkUpdate} checking={pwa.checking} />} />
            )}
          </div>
        )}
      </main>

      <UpdateBanner show={pwa.needRefresh} onUpdate={pwa.applyUpdate} onDismiss={pwa.dismiss} />

      {/* mobile bottom bar */}
      <nav className="fixed inset-x-0 bottom-0 z-10 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden" aria-label="Sections">
        <div className="mx-auto grid max-w-md grid-cols-4 rounded-2xl border border-line bg-surface/90 p-1.5 shadow-xl shadow-black/20 backdrop-blur-lg">
          {TABS.map(({ id, label, Icon }) => {
            const on = tab === id;
            return (
              <button key={id} onClick={() => setTab(id)} aria-current={on ? 'page' : undefined}
                className={`flex flex-col items-center gap-0.5 rounded-xl py-2 text-[11px] font-medium transition ${on ? 'bg-brand-soft text-brand' : 'text-muted hover:text-fg'}`}>
                <Icon size={20} strokeWidth={on ? 2.4 : 2} />{label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

function PasswordInput({ value, onChange, placeholder, autoComplete, invalid }: {
  value: string; onChange: (v: string) => void; placeholder: string; autoComplete: string; invalid?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        className={`${inputCls} pr-10 ${invalid ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/30' : ''}`}
        type={show ? 'text' : 'password'} required minLength={6} placeholder={placeholder}
        autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid || undefined}
      />
      <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted hover:text-fg">
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

function Auth() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const signingUp = mode === 'up';
  const mismatch = signingUp && confirm.length > 0 && password !== confirm;

  const switchMode = () => {
    setMode(signingUp ? 'in' : 'up');
    setConfirm('');
    setMsg(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (signingUp && password !== confirm) {
      setMsg({ text: 'Passwords do not match.', ok: false });
      return;
    }
    setBusy(true);
    const { data, error } = signingUp
      ? await supabase.auth.signUp({ email, password })
      : await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) setMsg({ text: error.message, ok: false });
    else if (signingUp && !data.session) setMsg({ text: 'Check your email to confirm your account.', ok: true });
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden p-4">
      <div aria-hidden className="pointer-events-none absolute -top-32 -left-24 h-80 w-80 rounded-full bg-emerald-500/20 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -right-24 -bottom-32 h-80 w-80 rounded-full bg-green-600/20 blur-3xl" />
      <div className="absolute right-4 top-4"><ThemeToggle /></div>

      <form onSubmit={submit} className={`${card} anim-rise relative w-full max-w-sm space-y-3 !p-6 shadow-xl`}>
        <div className="flex items-center gap-3">
          <Logo size={44} />
          <div>
            <h1 className="text-xl font-bold tracking-tight">BunkSafe</h1>
            <p className="text-sm text-muted">{signingUp ? 'Create your account' : 'Welcome back'}</p>
          </div>
        </div>

        <input className={inputCls} type="email" required placeholder="Email" autoComplete="email"
          value={email} onChange={(e) => setEmail(e.target.value)} />
        <PasswordInput value={password} onChange={setPassword} placeholder="Password"
          autoComplete={signingUp ? 'new-password' : 'current-password'} />
        {signingUp && (
          <>
            <PasswordInput value={confirm} onChange={setConfirm} placeholder="Confirm password"
              autoComplete="new-password" invalid={mismatch} />
            {mismatch && <p className="text-xs text-rose-600 dark:text-rose-400">Passwords do not match.</p>}
            {!mismatch && <p className="text-xs text-muted">At least 6 characters.</p>}
          </>
        )}

        {msg && (
          <p role="alert" className={`text-sm ${msg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
            {msg.text}
          </p>
        )}
        <button className={`${btnPrimary} w-full`} disabled={busy || mismatch}>
          {busy && <Loader2 size={16} className="animate-spin" />}
          {signingUp ? 'Sign up' : 'Sign in'}
        </button>
        <button type="button" className="w-full text-sm font-medium text-brand" onClick={switchMode}>
          {signingUp ? 'Have an account? Sign in' : 'New here? Create an account'}
        </button>
      </form>
    </div>
  );
}

function Center({ children }: { children: ReactNode }) {
  return <div className="flex min-h-[60vh] items-center justify-center p-4">{children}</div>;
}
