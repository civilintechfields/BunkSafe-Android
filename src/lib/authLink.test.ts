import { describe, expect, it } from 'vitest';
import { NATIVE_AUTH_REDIRECT, parseAuthLink } from './authLink';

describe('parseAuthLink', () => {
  it('reads tokens from the hash (implicit flow)', () => {
    expect(parseAuthLink(`${NATIVE_AUTH_REDIRECT}#access_token=a1&refresh_token=r1&expires_in=3600&type=signup`))
      .toEqual({ kind: 'tokens', accessToken: 'a1', refreshToken: 'r1' });
  });
  it('reads a code from the query (PKCE flow)', () => {
    expect(parseAuthLink(`${NATIVE_AUTH_REDIRECT}?code=abc123`)).toEqual({ kind: 'code', code: 'abc123' });
  });
  it('turns an expired-link error into a friendly message', () => {
    const r = parseAuthLink(`${NATIVE_AUTH_REDIRECT}#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`);
    expect(r?.kind).toBe('error');
    expect(r && 'message' in r && r.message).toMatch(/expired or was already used/);
  });
  it('passes other errors through', () => {
    expect(parseAuthLink(`${NATIVE_AUTH_REDIRECT}?error_description=Something+else`)).toEqual({ kind: 'error', message: 'Something else' });
  });
  it('ignores a plain open and foreign links', () => {
    expect(parseAuthLink(NATIVE_AUTH_REDIRECT)).toBeNull();
    expect(parseAuthLink('https://example.com/#access_token=a&refresh_token=b')).toBeNull();
  });
});
