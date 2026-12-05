/** Android app updates: compares this build against the latest GitHub Release (the CI publishes one per build). */
export interface LatestRelease { build: number; url: string }

export const CURRENT_BUILD = Number(import.meta.env.VITE_APP_BUILD ?? 0) || 0;
/** Full version shown to the person, like 2.1.57. Empty when running the web app or a local build. */
export const CURRENT_VERSION = ((import.meta.env.VITE_APP_VERSION as string | undefined) ?? '').trim();
const REPO = (import.meta.env.VITE_GITHUB_REPO as string | undefined)?.trim(); // "owner/repo"

export const updatesConfigured = () => Boolean(REPO) && CURRENT_BUILD > 0;

/** Latest release, or null if none / offline / not configured. Tags look like v<version>.<build> (the build number is always the last part). */
export async function fetchLatestRelease(): Promise<LatestRelease | null> {
  if (!REPO) return null;
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return null;
    const rel = await res.json() as { tag_name?: string; html_url?: string; assets?: { name: string; browser_download_url: string }[] };
    const build = Number(rel.tag_name?.split('.').pop());
    if (!Number.isFinite(build)) return null;
    const apk = rel.assets?.find((a) => a.name.endsWith('.apk'))?.browser_download_url;
    return { build, url: apk ?? rel.html_url ?? `https://github.com/${REPO}/releases/latest` };
  } catch { return null; }
}
