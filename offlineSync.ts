/**
 * offlineSync.ts
 * Pure helpers for the offline queue: op types, client-side ids, and deciding whether a failed
 * request should be retried later (no network / expired token / server down) or dropped
 * (the server understood the request and rejected it, e.g. a constraint violation).
 */
import { supabase } from './supabase';

type Row = Record<string, unknown>;
type Match = Record<string, string | number>;

/** One change made locally that still has to reach Supabase. Replayed in order. */
export type Op =
  | { id: string; kind: 'upsert'; table: string; row: Row | Row[]; onConflict?: string }
  | { id: string; kind: 'update'; table: string; match: Match; patch: Row }
  | { id: string; kind: 'delete'; table: string; match: Match };

export type NewOp =
  | { kind: 'upsert'; table: string; row: Row | Row[]; onConflict?: string }
  | { kind: 'update'; table: string; match: Match; patch: Row }
  | { kind: 'delete'; table: string; match: Match };

/** UUID generated on the device, so rows created offline already have their final primary key. */
export function newId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface FailInfo { message: string; code?: string | null; status?: number }

/**
 * true  = try again later (offline, timeout, 5xx, rate limit, expired/missing token)
 * false = permanent: retrying the same request can never succeed, so it must be dropped.
 */
export function isRetryable(e: FailInfo): boolean {
  const s = e.status ?? 0;
  if (s === 0) return true;                       // fetch threw: no network
  if (s === 401 || s === 408 || s === 429 || s >= 500) return true;
  if (e.code === 'PGRST301' || /jwt (expired|invalid)/i.test(e.message)) return true;
  if (!e.code && /failed to fetch|network|load failed|timeout|aborted/i.test(e.message)) return true;
  return false;
}

/** Result of replaying one op. */
export type OpResult = { ok: true } | { ok: false; retry: boolean; message: string };

export async function runOp(op: Op): Promise<OpResult> {
  const t = supabase.from(op.table);
  let res: { error: { message: string; code?: string } | null; status: number };
  if (op.kind === 'upsert') {
    res = await t.upsert(op.row, op.onConflict ? { onConflict: op.onConflict } : undefined);
  } else if (op.kind === 'update') {
    let q = t.update(op.patch);
    for (const [k, v] of Object.entries(op.match)) q = q.eq(k, v);
    res = await q;
  } else {
    let q = t.delete();
    for (const [k, v] of Object.entries(op.match)) q = q.eq(k, v);
    res = await q;
  }
  if (!res.error) return { ok: true };
  return { ok: false, retry: isRetryable({ ...res.error, status: res.status }), message: res.error.message };
}
