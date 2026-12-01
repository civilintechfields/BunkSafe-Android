/**
 * Rebuilds a weekly timetable from OCR word boxes.
 *
 * OCR only gives us words and their positions. This module groups them into
 * cells, finds the day labels and the period-time labels, and then maps every
 * cell to (day, start time). It supports both layouts (days down the side or
 * days across the top), classes that span several periods, and skips breaks.
 * Pure functions, no browser APIs, so it is fully unit-testable.
 */
import type { SubjectCategory } from './attendanceEngine';

export interface OcrWord { text: string; x0: number; y0: number; x1: number; y1: number; conf: number }
export interface ParsedSubject { name: string; category: SubjectCategory }
export interface ParsedSlot { day_of_week: number; start_time: string; subject: string }
export interface ParsedTimetable { subjects: ParsedSubject[]; slots: ParsedSlot[] }

interface Box { x0: number; y0: number; x1: number; y1: number }
interface Part extends Box { text: string }
interface Block extends Box { lines: string[]; text: string; parts: Part[] }

// ------------------------------------------------------------------ helpers
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

const DAYS: Record<string, number> = {
  monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6, sunday: 0, sun: 0,
};
export function matchDay(raw: string): number | null {
  const s = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (s.length < 3) return null;
  if (s in DAYS) return DAYS[s];
  if (s.length >= 6) // tolerate one OCR slip in the long names ("Wednesdav")
    for (const [name, dow] of Object.entries(DAYS))
      if (name.length >= 6 && name[0] === s[0] && levenshtein(name, s) <= 1) return dow;
  return null;
}

/** First clock time in a label as 'HH:MM'. Handles '9:00-10:00', '9.00 AM', '2:30 pm', '9-10'. */
export function parseStartTime(label: string): string | null {
  const t = label.replace(/\u2013|\u2014/g, '-');
  type Hit = { at: number; h: number; min: string; ap?: string };
  const hits: Hit[] = [];
  const dotted = /(\d{1,2})\s*[:.]\s*([0-5]\d)\s*([ap])?\.?m?\.?/gi;       // 9:00, 10.00 a.m., 2:30 pm
  const compact = /\b(\d{1,2})([0-5]\d)\s*([ap])\.?\s*m\b/gi;               // OCR dropped the dot: "1200 pm"
  for (const re of [dotted, compact])
    for (const m of t.matchAll(re)) hits.push({ at: m.index ?? 0, h: +m[1], min: m[2], ap: m[3]?.toLowerCase() });
  hits.sort((a, b) => a.at - b.at);
  let hit: Hit | undefined = hits[0];
  if (!hit) {
    const m = /^\D*(\d{1,2})\s*(?:-|to)\s*\d{1,2}\D*$/i.exec(t.trim()); // bare "9-10"
    if (!m) return null;
    hit = { at: 0, h: +m[1], min: '00' };
  }
  let h = hit.h;
  if (h > 23) return null;
  if (hit.ap === 'p' && h < 12) h += 12;
  else if (hit.ap === 'a' && h === 12) h = 0;
  else if (!hit.ap && h >= 1 && h <= 7) h += 12; // college hours: 1-7 without am/pm means afternoon
  return `${String(h).padStart(2, '0')}:${hit.min}`;
}

const SKIP = /^(lunch|break|short break|recess|interval|tea|tea break|lunch break|free|free period|nil|n\/a|-+|\u2014+)$/i;
const NOT_SUBJECT_LINE = [
  /^(dr|prof|mr|mrs|ms|er|sir|miss|madam)\b\.?/i,
  /\b(room|rm|hall|block|lab\s*no|class\s*room)\b/i,
  /^[A-Za-z]{0,3}[-\s]?\d{1,4}[A-Za-z]?$/, // room codes like "204", "A-12", "LH3"
];

export function cleanSubject(lines: string[]): string {
  const cleaned = lines.map((l) => l.replace(/[^A-Za-z0-9 &.()/+'-]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const keep = cleaned.filter((l) => !NOT_SUBJECT_LINE.some((re) => re.test(l)));
  const out = (keep.length ? keep : cleaned.slice(0, 1)).join(' ')
    .replace(/\b\d{1,2}[:.]\d{2}\b/g, '')
    .replace(/\s*\(\s*(?=[A-Z0-9]*[A-Z])[A-Z0-9]{2,3}\s*\)?\s*$/, '') // trailing faculty code: "RC (SB)" -> "RC"
    .replace(/\s*\(?(?=[A-Z0-9]*[A-Z])[A-Z0-9]{2,3}\)\s*$/, '')
    .replace(/^[\s.\-/&+]+|[\s.\-/+&]+$/g, '').replace(/\s+/g, ' ').trim();
  return out.replace(/(?<=[A-Za-z])0|0(?=[A-Za-z])/g, 'O').slice(0, 60); // '0S Lab' -> 'OS Lab'
}

/** 'Maths Ill' -> 'Maths III': a short word made only of I/l/1 is a roman numeral. */
export const fixNumerals = (n: string) => n.replace(/\b[Il1|]{2,4}\b/g, (m) => 'I'.repeat(m.length));

export const categoryOf = (name: string): SubjectCategory =>
  /\b(lab|labs|laboratory|practical|practicals|prac|workshop)\b|lab$/i.test(name) ? 'practical' : 'theory';

// ------------------------------------------------------------- grouping
function buildBlocks(words: OcrWord[]): Block[] {
  const h = median(words.map((w) => w.y1 - w.y0)) || 12;

  // 1. words -> text lines (similar vertical centre)
  const sorted = [...words].sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
  const lines: OcrWord[][] = [];
  for (const w of sorted) {
    const cy = (w.y0 + w.y1) / 2;
    const line = lines.find((l) => {
      const lc = l.reduce((s, x) => s + (x.y0 + x.y1) / 2, 0) / l.length;
      return Math.abs(lc - cy) < 0.5 * h;
    });
    if (line) line.push(w); else lines.push([w]);
  }

  // 2. text lines -> phrases (split where there is a wide horizontal gap = another cell)
  const phrases: (Box & { text: string })[] = [];
  for (const l of lines) {
    l.sort((a, b) => a.x0 - b.x0);
    let cur: OcrWord[] = [];
    const flush = () => {
      if (!cur.length) return;
      phrases.push({
        x0: Math.min(...cur.map((w) => w.x0)), x1: Math.max(...cur.map((w) => w.x1)),
        y0: Math.min(...cur.map((w) => w.y0)), y1: Math.max(...cur.map((w) => w.y1)),
        text: cur.map((w) => w.text).join(' '),
      });
      cur = [];
    };
    for (const w of l) {
      if (cur.length && w.x0 - cur[cur.length - 1].x1 > 1.6 * h) flush();
      cur.push(w);
    }
    flush();
  }

  // 3. phrases -> blocks (vertically stacked phrases that overlap horizontally = one multi-line cell)
  const solo = phrases.map((p) => matchDay(p.text) !== null); // a day label is always its own block
  const parent = phrases.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < phrases.length; i++)
    for (let j = i + 1; j < phrases.length; j++) {
      if (solo[i] || solo[j]) continue;
      const a = phrases[i], b = phrases[j];
      const [top, bot] = a.y0 <= b.y0 ? [a, b] : [b, a];
      const gap = bot.y0 - top.y1;
      const ov = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      const minW = Math.min(a.x1 - a.x0, b.x1 - b.x0);
      if (gap < 0.6 * h && gap > -0.5 * h && ov > 0.3 * minW) parent[find(i)] = find(j);
    }
  const groups = new Map<number, (Box & { text: string })[]>();
  phrases.forEach((p, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), p]); });
  return [...groups.values()].map((g) => {
    g.sort((a, b) => a.y0 - b.y0);
    return {
      x0: Math.min(...g.map((p) => p.x0)), x1: Math.max(...g.map((p) => p.x1)),
      y0: Math.min(...g.map((p) => p.y0)), y1: Math.max(...g.map((p) => p.y1)),
      lines: g.map((p) => p.text), text: g.map((p) => p.text).join(' '), parts: g,
    };
  });
}

// ---------------------------------------------------------------- main
const toMin = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);
const fromMin = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export interface CellRect { x: number; y: number; w: number; h: number }
export interface ParseOptions {
  /** Re-reads one cell region on its own (more accurate than the full-page pass). Returns its text, or '' */
  readCell?: (rect: CellRect) => Promise<{ text: string; conf: number }>;
  imageSize?: { w: number; h: number };
}

export async function parseTimetableFromWords(input: OcrWord[], opts: ParseOptions = {}): Promise<ParsedTimetable> {
  // Day names and clock times are kept even at low confidence; everything else must be reasonably sure.
  const words = input.filter((w) => w.text.trim() && (w.conf >= 30 || matchDay(w.text) !== null || /\d[:.]\d{2}/.test(w.text)));
  if (words.length < 6) throw new Error('Very little text was readable in that image. Try a sharper, well-lit photo.');
  const blocks = buildBlocks(words);
  const W = opts.imageSize?.w ?? Math.max(...words.map((w) => w.x1));
  const H = opts.imageSize?.h ?? Math.max(...words.map((w) => w.y1));

  // ---- 1. find day labels and decide the orientation
  const dayCands = blocks.flatMap((b) => {
    const dow = b.lines.length <= 2 ? matchDay(b.lines[0]) : null;
    return dow === null ? [] : [{ b, dow }];
  });
  const cx = (b: Box) => (b.x0 + b.x1) / 2, cy = (b: Box) => (b.y0 + b.y1) / 2;
  const bestGroup = <T extends { b: Box }>(items: T[], key: (t: T) => string | number, center: (b: Box) => number, tol: number): T[] => {
    let best: T[] = [];
    for (const pivot of items) {
      const g = items.filter((c) => Math.abs(center(c.b) - center(pivot.b)) <= tol);
      const distinct = [...new Map(g.map((c) => [key(c), c])).values()];
      if (distinct.length > best.length) best = distinct;
    }
    return best;
  };
  const rowsGroup = bestGroup(dayCands, (c) => c.dow, cx, 0.1 * W); // days stacked down the left
  const colsGroup = bestGroup(dayCands, (c) => c.dow, cy, 0.05 * H); // days across the top
  const daysDown = rowsGroup.length >= colsGroup.length;
  const dayLabels = daysDown ? rowsGroup : colsGroup;
  if (dayLabels.length < 2) throw new Error("Couldn't find the day names (Mon, Tue, …). Make sure the whole timetable is visible.");

  // axis accessors: "day axis" runs across days, "time axis" runs across periods
  const dPos = (b: Box) => (daysDown ? cy(b) : cx(b));
  const dHi = (b: Box) => (daysDown ? b.y1 : b.x1);
  const tPos = (b: Box) => (daysDown ? cx(b) : cy(b));
  const tLo = (b: Box) => (daysDown ? b.x0 : b.y0);
  const tHi = (b: Box) => (daysDown ? b.x1 : b.y1);

  const labelSet = new Set(dayLabels.map((d) => d.b));
  const dayOrd = (dow: number) => (dow === 0 ? 7 : dow); // Sunday last
  const found0 = [...dayLabels].map((d) => ({ dow: d.dow, pos: dPos(d.b), b: d.b })).sort((a, b) => a.pos - b.pos);
  // Day columns are evenly spaced: fill in a day whose label OCR missed (e.g. Wed between Tue and Thu).
  const perDay = found0.slice(1).map((d, i) => (d.pos - found0[i].pos) / Math.max(1, dayOrd(d.dow) - dayOrd(found0[i].dow)));
  const dayStep = median(perDay);
  const dayPts: { dow: number; pos: number }[] = [];
  found0.forEach((d, i) => {
    dayPts.push({ dow: d.dow, pos: d.pos });
    const next = found0[i + 1];
    if (!next) return;
    const gapDays = dayOrd(next.dow) - dayOrd(d.dow);
    if (gapDays < 2 || gapDays > 4 || Math.abs((next.pos - d.pos) / gapDays - dayStep) > 0.35 * dayStep) return;
    for (let k = 1; k < gapDays; k++) dayPts.push({ dow: (dayOrd(d.dow) + k) % 7, pos: d.pos + ((next.pos - d.pos) * k) / gapDays });
  });
  const dayGap = (dayPts[dayPts.length - 1].pos - dayPts[0].pos) / (dayPts.length - 1);
  const firstDay = dayPts[0].pos;

  // ---- 2. period time labels: a column (or row) of times that sits before the first day
  const headerAt = median(found0.map((d) => tPos(d.b)));
  const timeCands = blocks.flatMap((b) => {
    if (labelSet.has(b) || dHi(b) > firstDay || tPos(b) <= headerAt) return [];
    const time = parseStartTime(b.text);
    return time ? [{ b, time }] : [];
  });
  const tolAlign = (daysDown ? 0.05 * H : 0.06 * W);
  let found = bestGroup(timeCands, (c) => c.time, (b) => (daysDown ? cy(b) : cx(b)), tolAlign)
    .map((c) => ({ pos: tPos(c.b), min: toMin(c.time) }))
    .sort((a, b) => a.pos - b.pos);
  // keep only entries whose times increase along the axis (drops misread digits)
  found = found.filter((c, i) => i === 0 || c.min > found[i - 1].min);
  if (found.length < 2) throw new Error("Couldn't find the period times (like 9:00-10:00). Make sure the time column is visible.");

  // Periods are evenly spaced: fill in rows whose label OCR garbled by interpolating between neighbours.
  const diffs = found.slice(1).map((c, i) => c.pos - found[i].pos);
  const sortedDiffs = [...diffs].sort((a, b) => a - b);
  const step = sortedDiffs[Math.floor((sortedDiffs.length - 1) / 3)]; // smallest typical row height (merged/tall rows are larger)
  const cols: { pos: number; time: string }[] = [];
  found.forEach((c, i) => {
    cols.push({ pos: c.pos, time: fromMin(c.min) });
    const next = found[i + 1];
    if (!next) return;
    const n = Math.round((next.pos - c.pos) / step);
    for (let k = 1; k < n && n <= 6; k++)
      cols.push({ pos: c.pos + ((next.pos - c.pos) * k) / n, time: fromMin(Math.round(c.min + ((next.min - c.min) * k) / n)) });
  });
  cols.sort((a, b) => a.pos - b.pos);

  const colGap = (cols[cols.length - 1].pos - cols[0].pos) / (cols.length - 1);
  const colRanges = cols.map((c, i) => ({
    time: c.time,
    lo: i === 0 ? c.pos - colGap / 2 : (cols[i - 1].pos + c.pos) / 2,
    hi: i === cols.length - 1 ? c.pos + colGap / 2 : (c.pos + cols[i + 1].pos) / 2,
  }));
  const dayRanges = dayPts.map((d, i) => ({
    dow: d.dow,
    lo: i === 0 ? d.pos - dayGap / 2 : (dayPts[i - 1].pos + d.pos) / 2,
    hi: i === dayPts.length - 1 ? d.pos + dayGap / 2 : (d.pos + dayPts[i + 1].pos) / 2,
  }));

  // ---- 3. assign every remaining block to a day and one or more periods
  const raw: { dow: number; time: string; name: string }[] = [];
  const taken = new Set<string>();
  const content = blocks
    .filter((b) => !labelSet.has(b) && !timeCands.some((t) => t.b === b))
    .sort((a, b) => dPos(a) - dPos(b) || tPos(a) - tPos(b));
  const periodOf = (p: Box) => colRanges.findIndex((c) => tPos(p) >= c.lo && tPos(p) < c.hi);
  const splitByPeriod = (b: Block): Block[] => {
    const groups: Part[][] = [];
    let lastIdx = -2;
    for (const p of b.parts) {
      const idx = periodOf(p);
      if (groups.length && idx === lastIdx) groups[groups.length - 1].push(p); else groups.push([p]);
      lastIdx = idx;
    }
    if (groups.length < 2) return [b];
    return groups.map((g) => ({
      x0: Math.min(...g.map((p) => p.x0)), x1: Math.max(...g.map((p) => p.x1)),
      y0: Math.min(...g.map((p) => p.y0)), y1: Math.max(...g.map((p) => p.y1)),
      lines: g.map((p) => p.text), text: g.map((p) => p.text).join(' '), parts: g,
    }));
  };
  for (const b of content.flatMap(splitByPeriod)) {
    const day = dayRanges.find((r) => dPos(b) >= r.lo && dPos(b) < r.hi);
    if (!day) continue;
    const centerCol = colRanges.findIndex((c) => tPos(b) >= c.lo && tPos(b) < c.hi);
    if (centerCol < 0) continue;
    const name = cleanSubject(b.lines);
    const isClass = /[A-Za-z]{2}/.test(name) && !SKIP.test(name);
    const f = (tPos(b) - colRanges[centerCol].lo) / (colRanges[centerCol].hi - colRanges[centerCol].lo);
    colRanges.forEach((c, i) => {
      const overlap = Math.min(tHi(b), c.hi) - Math.max(tLo(b), c.lo);
      const spans =
        i === centerCol ||
        overlap > 0.4 * (c.hi - c.lo) || // text really covers this period
        (i === centerCol - 1 && f < 0.3) || (i === centerCol + 1 && f > 0.7); // centred on the border of a merged cell
      if (!spans) return;
      const k = `${day.dow}|${c.time}`;
      if (taken.has(k)) return;
      const isBreak = SKIP.test(name);
      if (!isClass && !isBreak) return; // junk text: leave the cell open so it gets re-read below
      taken.add(k); // breaks/lunch also claim their cells so they are not re-read
      if (isClass) raw.push({ dow: day.dow, time: c.time, name });
    });
  }

  // ---- 3b. re-read cells the page-wide pass missed, one small region at a time
  if (opts.readCell) {
    const gaps = dayRanges.flatMap((d) => colRanges.map((c) => ({ d, c }))).filter(({ d, c }) => !taken.has(`${d.dow}|${c.time}`)).slice(0, 80);
    for (const { d, c } of gaps) {
      const padD = (d.hi - d.lo) * 0.1, padT = (c.hi - c.lo) * 0.18;
      const x = daysDown ? c.lo + padT : d.lo + padD, y = daysDown ? d.lo + padD : c.lo + padT;
      const w = daysDown ? c.hi - c.lo - 2 * padT : d.hi - d.lo - 2 * padD, h = daysDown ? d.hi - d.lo - 2 * padD : c.hi - c.lo - 2 * padT;
      const rect = { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), w: Math.round(Math.min(w, W - x)), h: Math.round(Math.min(h, H - y)) };
      if (rect.w < 20 || rect.h < 10) continue;
      const { text, conf } = await opts.readCell(rect);
      const name = cleanSubject(text.split('\n'));
      const letters = (name.match(/[A-Za-z]/g) ?? []).length;
      const alphaRatio = letters / Math.max(1, name.replace(/\s/g, '').length);
      // Tesseract's confidence is unreliable for one-word cells, so judge the text's shape too.
      const hasFacultyCode = /[(\s][A-Z0-9]{2,3}\)\s*$/m.test(text); // "TE (BN)" style cells are almost certainly classes
      const plausible = letters >= 2 && !SKIP.test(name) &&
        ((letters >= 4 && alphaRatio >= 0.7 && conf >= 10) || (conf >= 60 && alphaRatio >= 0.7) || (hasFacultyCode && conf >= 40));
      if (plausible) raw.push({ dow: d.dow, time: c.time, name });
    }
  }
  if (!raw.length) throw new Error('Found the grid but no class names inside it. Try a closer, straighter photo.');

  // ---- 4. fold OCR spelling variants of the same subject into one
  const key = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/[l1]/g, 'i'); // I / l / 1 are indistinguishable to OCR
  const freq = new Map<string, number>();
  raw.forEach((r) => freq.set(r.name, (freq.get(r.name) ?? 0) + 1));
  const canon: string[] = [];
  const canonOf = new Map<string, string>();
  [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).forEach(([name]) => {
    const k = key(name);
    const tol = k.length >= 12 ? 2 : k.length >= 6 ? 1 : 0;
    const hit = canon.find((c) => levenshtein(key(c), k) <= tol);
    if (hit) canonOf.set(name, hit); else { canon.push(name); canonOf.set(name, name); }
  });

  return {
    subjects: canon.map((name) => ({ name: fixNumerals(name), category: categoryOf(name) })),
    slots: raw.map((r) => ({ day_of_week: r.dow, start_time: r.time, subject: fixNumerals(canonOf.get(r.name)!) })),
  };
}
