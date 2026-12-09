import { useEffect, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { supabase } from '../lib/supabase';
import { isNative } from '../lib/notify';
import { parseAuthLink } from '../lib/authLink';

let lastHandled = '';

/** Opens the app from the confirm-email link and signs the person in. Returns a message to show on the sign-in screen if the link failed. */
export function useAuthLinks(): string | null {
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!isNative) return;
    let alive = true;
    const handle = async (url: string) => {
      if (url === lastHandled) return;
      const link = parseAuthLink(url);
      if (!link) return;
      lastHandled = url;
      if (link.kind === 'error') { if (alive) setProblem(link.message); return; }
      const res = link.kind === 'tokens'
        ? await supabase.auth.setSession({ access_token: link.accessToken, refresh_token: link.refreshToken })
        : await supabase.auth.exchangeCodeForSession(link.code);
      // On success the auth listener in App signs the person in; only a failure needs a message.
      if (res.error && alive) setProblem(`Could not confirm your email: ${res.error.message}`);
    };
    void CapApp.getLaunchUrl().then((l) => { if (l?.url) void handle(l.url); }).catch(() => undefined);
    const sub = CapApp.addListener('appUrlOpen', (e) => void handle(e.url));
    return () => { alive = false; void sub.then((h) => h.remove()); };
  }, []);
  return problem;
}
