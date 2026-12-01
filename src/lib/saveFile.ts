/**
 * saveFile.ts: hands a generated file to the user.
 * Android app: written to the app cache, then the system share sheet opens (Save to Drive / Files / WhatsApp...).
 * Browser: a normal download.
 */
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

function toBase64(data: string | Uint8Array): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function download(name: string, mime: string, data: string | Uint8Array): string {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return `Saved ${name} to your downloads.`;
}

/** Returns a short message describing what happened. Throws only on a real failure. */
export async function saveFile(name: string, mime: string, data: string | Uint8Array): Promise<string> {
  if (!Capacitor.isNativePlatform()) return download(name, mime, data);
  const { uri } = await Filesystem.writeFile({ path: name, data: toBase64(data), directory: Directory.Cache });
  try {
    await Share.share({ title: name, url: uri, dialogTitle: `Save or send ${name}` });
    return `${name} is ready. Choose where to save or send it.`;
  } catch (e) {
    if (/cancel/i.test(String((e as Error)?.message ?? e))) return 'Cancelled.';
    throw e;
  }
}
