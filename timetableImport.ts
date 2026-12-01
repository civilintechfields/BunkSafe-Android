import type { Worker } from 'tesseract.js';
import { autoLevels, contentBounds, removeGridLines, sharpen } from './imagePrep';
import { parseTimetableFromWords, type OcrWord, type ParsedTimetable } from './timetableLayout';

export type { ParsedSubject, ParsedSlot, ParsedTimetable } from './timetableLayout';

const toGray = (img: ImageData): Uint8Array => {
  const g = new Uint8Array(img.width * img.height);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = (img.data[p] * 299 + img.data[p + 1] * 587 + img.data[p + 2] * 114) / 1000;
  return g;
};

/**
 * Prepares a photo/screenshot for OCR, entirely on-device:
 * trim borders -> upscale small text -> grayscale + contrast -> erase table grid lines.
 */
async function preprocess(file: File, sharp = false): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error('That file could not be read as an image.');

  // 1. find the content area at native resolution (drops white margins and black letterbox bars)
  const probe = document.createElement('canvas');
  probe.width = bmp.width; probe.height = bmp.height;
  const pctx = probe.getContext('2d', { willReadFrequently: true })!;
  pctx.fillStyle = '#fff'; pctx.fillRect(0, 0, probe.width, probe.height);
  pctx.drawImage(bmp, 0, 0);
  const probeGray = toGray(pctx.getImageData(0, 0, probe.width, probe.height));
  autoLevels(probeGray);
  const b = contentBounds(probeGray, probe.width, probe.height);

  // 2. upscale so text is ~30px tall (small screenshots need up to 6x), cap very large photos
  const longest = Math.max(b.w, b.h);
  const scale = longest < 3000 ? Math.min(6, 3000 / longest) : Math.min(1, 3200 / longest);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(b.w * scale); canvas.height = Math.round(b.h * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Image processing is not supported in this browser.');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, b.x, b.y, b.w, b.h, 0, 0, canvas.width, canvas.height);
  bmp.close();

  // 3. contrast + grid-line removal
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const gray = toGray(img);
  autoLevels(gray);
  if (sharp) sharpen(gray, canvas.width, canvas.height);
  removeGridLines(gray, canvas.width, canvas.height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) { img.data[p] = img.data[p + 1] = img.data[p + 2] = gray[i]; img.data[p + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * OCR + layout on an already-prepared image. Shared by the app and the Node test script.
 * Pass 1 reads the whole page to find the grid; pass 2 re-reads any cells pass 1 missed.
 */
export async function readTimetable(worker: Worker, image: Parameters<Worker['recognize']>[0], size: { w: number; h: number }): Promise<ParsedTimetable> {
  await worker.setParameters({ tessedit_pageseg_mode: '11' as never }); // sparse text
  const { data } = await worker.recognize(image, {}, { blocks: true });
  const words: OcrWord[] = (data.blocks ?? []).flatMap((b) =>
    b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((w) => ({
      text: w.text, conf: w.confidence, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1,
    })))));

  let cellMode = false;
  return parseTimetableFromWords(words, {
    imageSize: size,
    readCell: async (r) => {
      if (!cellMode) { await worker.setParameters({ tessedit_pageseg_mode: '6' as never }); cellMode = true; } // single block
      const res = await worker.recognize(image, { rectangle: { left: r.x, top: r.y, width: r.w, height: r.h } });
      return { text: res.data.text, conf: res.data.confidence };
    },
  });
}

const THIN_RESULT = 24; // fewer classes than this on a full timetable usually means the first read was poor

/** Reads a timetable image fully in the browser with Tesseract.js (free, works offline after first use, nothing uploaded). */
export async function parseTimetableImage(file: File, onProgress?: (pct: number, label: string) => void): Promise<ParsedTimetable> {
  onProgress?.(0, 'Preparing image…');
  const first = await preprocess(file);
  onProgress?.(0, 'Loading reader…');
  const { createWorker } = await import('tesseract.js'); // lazy: keeps the main bundle small
  let stage = 'Reading text…';
  const worker = await createWorker('eng', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') onProgress?.(Math.round(m.progress * 100), stage);
      else if (m.status.includes('loading')) onProgress?.(0, 'Downloading language data (first time only)…');
    },
  });
  try {
    let best: ParsedTimetable | null = null;
    let firstError: Error | null = null;
    try { best = await readTimetable(worker, first, { w: first.width, h: first.height }); }
    catch (e) { firstError = e instanceof Error ? e : new Error(String(e)); }

    if (!best || best.slots.length < THIN_RESULT) {
      // Second opinion: same image, sharpened. Helps with slightly blurry photos.
      stage = 'Trying a sharper read…';
      onProgress?.(0, stage);
      try {
        const second = await preprocess(file, true);
        const alt = await readTimetable(worker, second, { w: second.width, h: second.height });
        if (!best || alt.slots.length > best.slots.length) best = alt;
      } catch { /* keep the first result or its error */ }
    }
    if (!best) throw firstError ?? new Error('Could not read a timetable from that image.');
    return best;
  } finally {
    await worker.terminate();
  }
}
