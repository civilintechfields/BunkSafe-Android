import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {} })); // the pure helpers under test need no real client
import { isRetryable, newId } from './offlineSync';

describe('isRetryable', () => {
  it('retries when there is no network (status 0)', () => {
    expect(isRetryable({ message: 'TypeError: Failed to fetch', status: 0 })).toBe(true);
  });
  it('retries on server trouble and expired tokens', () => {
    expect(isRetryable({ message: 'x', status: 503 })).toBe(true);
    expect(isRetryable({ message: 'x', status: 429 })).toBe(true);
    expect(isRetryable({ message: 'JWT expired', code: 'PGRST301', status: 401 })).toBe(true);
  });
  it('drops requests the server rejected for good', () => {
    expect(isRetryable({ message: 'duplicate key', code: '23505', status: 409 })).toBe(false);
    expect(isRetryable({ message: 'violates row-level security', code: '42501', status: 403 })).toBe(false);
    expect(isRetryable({ message: 'bad input', code: '22P02', status: 400 })).toBe(false);
  });
});

describe('newId', () => {
  it('makes unique RFC-4122 v4 ids', () => {
    const a = newId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newId()).not.toBe(a);
  });
});
