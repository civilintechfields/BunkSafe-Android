import { CloudOff, Loader2, RefreshCw, Cloud } from 'lucide-react';
import type { Data } from '../hooks/useAttendance';
import { btnGhost, card } from './ui';

const ago = (t: number | null) => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : new Date(t).toLocaleDateString();
};

/** Small pill for the header: offline / syncing / N waiting. Hidden when everything is in sync. */
export function SyncBadge({ d }: { d: Data }) {
  const { online, pending, syncing } = d.sync;
  if (syncing) {
    return (
      <span role="status" className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-muted">
        <Loader2 size={12} className="animate-spin" /> Syncing…
      </span>
    );
  }
  if (!online) {
    return (
      <span role="status" className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
        <CloudOff size={12} /> Offline{pending ? ` · ${pending}` : ''}
      </span>
    );
  }
  if (pending) {
    return (
      <span role="status" className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-muted">
        {pending} waiting
      </span>
    );
  }
  return null;
}

/** Shown under the header while offline so it is clear that changes are being kept on the device. */
export function OfflineBanner({ d }: { d: Data }) {
  if (d.sync.online) return null;
  return (
    <div role="status" className="mx-auto mt-3 max-w-5xl rounded-xl bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-500/15 dark:text-amber-200 sm:mx-4 lg:mx-auto">
      You're offline. Everything still works, and changes are saved on this device and sent to the server
      automatically when you're back online{d.sync.pending ? ` (${d.sync.pending} waiting)` : ''}.
    </div>
  );
}

/** Settings card with the sync state and a manual "Sync now". */
export function SyncCard({ d }: { d: Data }) {
  const { online, pending, syncing, lastSynced, syncNow } = d.sync;
  return (
    <div className={`${card} space-y-3`}>
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        {online ? <Cloud size={16} /> : <CloudOff size={16} />} Offline &amp; sync
      </h2>
      <p className="text-sm text-muted">
        All your data is stored on this device, so the app works without internet. Changes made offline are
        uploaded automatically once you're connected.
      </p>
      <ul className="space-y-1 text-sm">
        <li>Status: <b>{syncing ? 'Syncing…' : online ? 'Online' : 'Offline'}</b></li>
        <li>Waiting to upload: <b>{pending}</b></li>
        <li>Last synced: <b>{ago(lastSynced)}</b></li>
      </ul>
      <button className={btnGhost} onClick={() => void syncNow()} disabled={syncing}>
        <RefreshCw size={16} className={syncing ? 'animate-spin' : ''} /> Sync now
      </button>
    </div>
  );
}
