/** Deep link used by the confirm-email message. Must match the intent-filter in AndroidManifest.xml and the Redirect URL added in Supabase. */
export const AUTH_SCHEME = 'io.github.civilintechfields.bunksafe';
export const NATIVE_AUTH_REDIRECT = `${AUTH_SCHEME}://auth-callback`;

export type AuthLink =
  | { kind: 'tokens'; accessToken: string; refreshToken: string }
  | { kind: 'code'; code: string }
  | { kind: 'error'; message: string };

/** Reads what Supabase put on the redirect: tokens after #, a ?code=, or an error. Returns null for any other URL. Pure, so it is unit-tested. */
export function parseAuthLink(url: string): AuthLink | null {
  if (!url.toLowerCase().startsWith(`${AUTH_SCHEME}://`)) return null;
  const hashAt = url.indexOf('#');
  const beforeHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const queryAt = beforeHash.indexOf('?');
  const params = new URLSearchParams(queryAt === -1 ? '' : beforeHash.slice(queryAt + 1));
  if (hashAt !== -1) new URLSearchParams(url.slice(hashAt + 1)).forEach((v, k) => params.set(k, v));

  const err = params.get('error_description') ?? params.get('error');
  if (err) {
    const expired = params.get('error_code') === 'otp_expired' || /expired|invalid/i.test(err);
    return { kind: 'error', message: expired ? 'This confirmation link has expired or was already used. Sign in, or sign up again to get a new email.' : err };
  }
  const access = params.get('access_token'), refresh = params.get('refresh_token');
  if (access && refresh) return { kind: 'tokens', accessToken: access, refreshToken: refresh };
  const code = params.get('code');
  if (code) return { kind: 'code', code };
  return null;
}
