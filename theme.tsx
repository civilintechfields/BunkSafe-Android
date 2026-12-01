import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';
const KEY = 'bunksafe-theme';

const read = (): ThemeMode => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'dark';
  } catch { return 'dark'; }
};
const prefersDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;

interface Ctx { mode: ThemeMode; resolved: 'light' | 'dark'; setMode: (m: ThemeMode) => void }
const ThemeCtx = createContext<Ctx>({ mode: 'system', resolved: 'light', setMode: () => {} });
export const useTheme = () => useContext(ThemeCtx);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(read); // dark unless the person chose otherwise
  const [sysDark, setSysDark] = useState(prefersDark);
  const resolved = mode === 'system' ? (sysDark ? 'dark' : 'light') : mode;

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => setSysDark(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#070908' : '#16a34a');
  }, [resolved]);

  const set = (m: ThemeMode) => {
    setMode(m);
    try { localStorage.setItem(KEY, m); } catch { /* storage unavailable */ }
  };
  return <ThemeCtx.Provider value={{ mode, resolved, setMode: set }}>{children}</ThemeCtx.Provider>;
}
