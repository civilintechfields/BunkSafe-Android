/**
 * Pure grayscale image helpers used before OCR. They work on a flat Uint8Array
 * (0 = black, 255 = white), so they run in the browser and in Node tests.
 */

/** Stretches contrast so the 2nd..98th percentile spans 0..255. */
export function autoLevels(gray: Uint8Array): void {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= gray.length * 0.02) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= gray.length * 0.02) { hi = v; break; } }
  const range = Math.max(1, hi - lo);
  for (let i = 0; i < gray.length; i++) gray[i] = Math.max(0, Math.min(255, ((gray[i] - lo) * 255) / range));
}

/**
 * Trims uniform borders (white margins, black letterbox bars, screenshot padding) from every
 * side, keeping a small margin. Returns the region to keep.
 */
export function contentBounds(gray: Uint8Array, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const uniform = (idx: (k: number) => number, n: number) => {
    let sum = 0;
    for (let k = 0; k < n; k++) sum += gray[idx(k)];
    const mean = sum / n;
    let near = 0;
    for (let k = 0; k < n; k++) if (Math.abs(gray[idx(k)] - mean) <= 24) near++;
    return near >= n * 0.985;
  };
  let y0 = 0, y1 = h - 1, x0 = 0, x1 = w - 1;
  while (y0 < y1 && uniform((k) => y0 * w + k, w)) y0++;
  while (y1 > y0 && uniform((k) => y1 * w + k, w)) y1--;
  while (x0 < x1 && uniform((k) => (y0 + k) * w + x0, y1 - y0 + 1)) x0++;
  while (x1 > x0 && uniform((k) => (y0 + k) * w + x1, y1 - y0 + 1)) x1--;
  if (x1 - x0 < 20 || y1 - y0 < 20) return { x: 0, y: 0, w, h }; // blank image: leave as is
  const mx = Math.round(w * 0.01), my = Math.round(h * 0.01);
  x0 = Math.max(0, x0 - mx); y0 = Math.max(0, y0 - my);
  x1 = Math.min(w - 1, x1 + mx); y1 = Math.min(h - 1, y1 + my);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Erases long horizontal and vertical dark runs (table borders) so that OCR sees
 * words instead of words glued to lines. Letters never have runs this long.
 */
export function removeGridLines(gray: Uint8Array, w: number, h: number): void {
  const DARK = 165, GAP = 3;
  const minH = Math.max(40, Math.round(w * 0.06));
  const minV = Math.max(40, Math.round(h * 0.04));
  const hMark = new Uint8Array(w * h), vMark = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    let start = -1, last = -1;
    const close = () => { if (start >= 0 && last - start + 1 >= minH) for (let x = start; x <= last; x++) hMark[y * w + x] = 1; start = -1; };
    for (let x = 0; x < w; x++) {
      if (gray[y * w + x] < DARK) { if (start < 0 || x - last > GAP) { close(); start = x; } last = x; }
    }
    close();
  }
  for (let x = 0; x < w; x++) {
    let start = -1, last = -1;
    const close = () => { if (start >= 0 && last - start + 1 >= minV) for (let y = start; y <= last; y++) vMark[y * w + x] = 1; start = -1; };
    for (let y = 0; y < h; y++) {
      if (gray[y * w + x] < DARK) { if (start < 0 || y - last > GAP) { close(); start = y; } last = y; }
    }
    close();
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (hMark[i]) { gray[i] = 255; if (y > 0) gray[i - w] = 255; if (y < h - 1) gray[i + w] = 255; }
      if (vMark[i]) { gray[i] = 255; if (x > 0) gray[i - 1] = 255; if (x < w - 1) gray[i + 1] = 255; }
    }
}

/** Unsharp mask (3x3) to rescue slightly blurry photos before OCR. */
export function sharpen(gray: Uint8Array, w: number, h: number, amount = 1.2): void {
  const src = gray.slice();
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const blur = (src[i - w - 1] + src[i - w] + src[i - w + 1] + src[i - 1] + src[i] + src[i + 1] + src[i + w - 1] + src[i + w] + src[i + w + 1]) / 9;
      const v = src[i] + amount * (src[i] - blur);
      gray[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
}
