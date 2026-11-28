import { describe, expect, it } from 'vitest';
import {
  cleanSubject, fixNumerals, levenshtein, matchDay, parseStartTime, parseTimetableFromWords, type OcrWord,
} from './timetableLayout';
import { contentBounds, removeGridLines } from './imagePrep';

const word = (text: string, cx: number, cy: number): OcrWord => {
  const w = text.length * 14;
  return { text, conf: 90, x0: cx - w / 2, x1: cx + w / 2, y0: cy - 15, y1: cy + 15 };
};
/** Lays out "a b c" as separate words centred on (cx, cy), one line. */
const phrase = (text: string, cx: number, cy: number): OcrWord[] => {
  const parts = text.split(' ');
  const widths = parts.map((p) => p.length * 14 + 10);
  let x = cx - widths.reduce((a, b) => a + b, 0) / 2;
  return parts.map((p, i) => { const w = word(p, x + (p.length * 14) / 2, cy); x += widths[i]; return w; });
};

describe('parseStartTime', () => {
  it.each([
    ['9:00-10:00', '09:00'], ['10.00 a.m. to 11.00 a.m.', '10:00'], ['12.00 p m to 01.00 pm', '12:00'],
    ['1200 p m to 01.00 pm', '12:00'], ['02.00 pm to 03.00 pm', '14:00'], ['2:30 PM', '14:30'],
    ['12:00 AM', '00:00'], ['11:00-12:00', '11:00'], ['9-10', '09:00'], ['1:00-2:00', '13:00'],
  ])('%s -> %s', (label, expected) => expect(parseStartTime(label)).toBe(expected));
  it('rejects non-times', () => {
    expect(parseStartTime('18th Aug 2026')).toBeNull();
    expect(parseStartTime('Lunch Break')).toBeNull();
  });
});

describe('matchDay', () => {
  it('matches names, abbreviations and one OCR slip in long names', () => {
    expect(matchDay('Monday')).toBe(1);
    expect(matchDay('Thurs.')).toBe(4);
    expect(matchDay('Wednesdav')).toBe(3);
    expect(matchDay('Sunday')).toBe(0);
  });
  it('does not match ordinary words', () => {
    expect(matchDay('Maths')).toBeNull();
    expect(matchDay('Sat')).toBe(6);
    expect(matchDay('Seat')).toBeNull();
  });
});

describe('cleanSubject / helpers', () => {
  it('strips faculty codes and teacher/room lines', () => {
    expect(cleanSubject(['RC (SB)'])).toBe('RC');
    expect(cleanSubject(['RC', '(SB)'])).toBe('RC');
    expect(cleanSubject(['CP (3K)'])).toBe('CP');
    expect(cleanSubject(['Data Structures', 'Dr. Rao', 'Room 204'])).toBe('Data Structures');
    expect(cleanSubject(['0S Lab'])).toBe('OS Lab');
  });
  it('fixes roman numerals and measures distance', () => {
    expect(fixNumerals('Maths Ill')).toBe('Maths III');
    expect(fixNumerals('Physics lI')).toBe('Physics II');
    expect(levenshtein('kitten', 'sitting')).toBe(3);
  });
});

describe('parseTimetableFromWords', () => {
  // days across the top, times down the left (like a typical college sheet)
  const COLS = [400, 700, 1000, 1300]; // Mon..Thu x
  const ROWS = [200, 300, 400, 500, 600]; // 09,10,11,12(lunch),13 y
  const header = (skipTime?: number): OcrWord[] => [
    ...['Monday', 'Tuesday', 'Wednesday', 'Thursday'].flatMap((d, i) => phrase(d, COLS[i], 100)),
    ...['9:00 - 10:00', '10:00 - 11:00', '11:00 - 12:00', '12:00 - 1:00', '1:00 - 2:00']
      .flatMap((t, i) => (i === skipTime ? [] : phrase(t, 100, ROWS[i]))),
  ];

  it('reads a days-across-top grid, skips lunch and reads a class that spans two periods', async () => {
    const words = [
      ...header(),
      ...phrase('Maths', COLS[0], ROWS[0]), ...phrase('Physics', COLS[1], ROWS[0]),
      ...phrase('Chem Lab', COLS[2], (ROWS[0] + ROWS[1]) / 2), // merged over 09:00 and 10:00
      ...phrase('Maths', COLS[3], ROWS[2]),
      ...phrase('LUNCH', COLS[0], ROWS[3]), ...phrase('LUNCH', COLS[1], ROWS[3]),
      ...phrase('English', COLS[0], ROWS[4]),
    ];
    const r = await parseTimetableFromWords(words);
    const at = (dow: number, t: string) => r.slots.find((s) => s.day_of_week === dow && s.start_time === t)?.subject;
    expect(at(1, '09:00')).toBe('Maths');
    expect(at(2, '09:00')).toBe('Physics');
    expect(at(3, '09:00')).toBe('Chem Lab');
    expect(at(3, '10:00')).toBe('Chem Lab');
    expect(at(4, '11:00')).toBe('Maths');
    expect(at(1, '13:00')).toBe('English');
    expect(r.slots.some((s) => s.start_time === '12:00')).toBe(false); // lunch is not a class
    expect(r.subjects.find((s) => s.name === 'Chem Lab')?.category).toBe('practical');
    expect(r.subjects.filter((s) => s.name === 'Maths')).toHaveLength(1);
  });

  it('interpolates a period whose time label could not be read', async () => {
    const words = [...header(2), ...phrase('Maths', COLS[0], ROWS[0]), ...phrase('Physics', COLS[0], ROWS[2]), ...phrase('Art', COLS[0], ROWS[4])];
    const r = await parseTimetableFromWords(words);
    expect(r.slots.find((s) => s.subject === 'Physics')?.start_time).toBe('11:00');
  });

  it('reads the transposed layout (days down the left)', async () => {
    const DAYS = [150, 250, 350]; // y of Mon..Wed
    const TIMES = [400, 700, 1000]; // x of 9, 10, 11
    const words = [
      ...['Monday', 'Tuesday', 'Wednesday'].flatMap((d, i) => phrase(d, 100, DAYS[i])),
      ...['9:00', '10:00', '11:00'].flatMap((t, i) => phrase(t, TIMES[i], 50)),
      ...phrase('Maths', TIMES[0], DAYS[0]), ...phrase('Physics', TIMES[1], DAYS[1]), ...phrase('Maths', TIMES[2], DAYS[2]),
    ];
    const r = await parseTimetableFromWords(words);
    expect(r.slots).toContainEqual({ day_of_week: 1, start_time: '09:00', subject: 'Maths' });
    expect(r.slots).toContainEqual({ day_of_week: 2, start_time: '10:00', subject: 'Physics' });
    expect(r.slots).toContainEqual({ day_of_week: 3, start_time: '11:00', subject: 'Maths' });
  });

  it('infers a day column whose label was misread', async () => {
    const words = header().filter((w) => w.text !== 'Wednesday');
    const r = await parseTimetableFromWords([...words, ...phrase('Maths', COLS[2], ROWS[0]), ...phrase('Art', COLS[3], ROWS[0])]);
    expect(r.slots).toContainEqual({ day_of_week: 3, start_time: '09:00', subject: 'Maths' });
    expect(r.slots).toContainEqual({ day_of_week: 4, start_time: '09:00', subject: 'Art' });
  });

  it('fills missed cells with the per-cell reader', async () => {
    const words = [...header(), ...phrase('Maths', COLS[0], ROWS[0])];
    const r = await parseTimetableFromWords(words, {
      readCell: async (rect) => (rect.x >= 540 && rect.x < 850 && rect.y < 250 ? { text: 'Biology\n', conf: 70 } : { text: '', conf: 0 }),
    });
    expect(r.slots).toContainEqual({ day_of_week: 2, start_time: '09:00', subject: 'Biology' });
  });

  it('explains what is missing when the grid cannot be found', async () => {
    await expect(parseTimetableFromWords(phrase('hello there general kenobi you are a bold one', 300, 300))).rejects.toThrow(/day names/);
    await expect(parseTimetableFromWords(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].flatMap((d, i) => phrase(d, 300 + 300 * i, 100)))).rejects.toThrow(/period times/);
  });
});

describe('imagePrep', () => {
  it('erases long grid lines but keeps text-sized marks', () => {
    const w = 400, h = 300, g = new Uint8Array(w * h).fill(255);
    for (let x = 20; x < 380; x++) { g[100 * w + x] = 0; g[101 * w + x] = 0; } // horizontal border
    for (let y = 20; y < 280; y++) g[y * w + 200] = 0; // vertical border
    for (let y = 150; y < 166; y++) for (let x = 60; x < 64; x++) g[y * w + x] = 0; // a letter-sized stroke
    removeGridLines(g, w, h);
    expect(g[100 * w + 300]).toBe(255);
    expect(g[150 * w + 200]).toBe(255);
    expect(g[158 * w + 62]).toBe(0);
  });

  it('trims black letterbox bars and white margins', () => {
    const w = 200, h = 200, g = new Uint8Array(w * h).fill(255);
    g.fill(0, 0, 40 * w); g.fill(0, 160 * w); // black bars top and bottom
    for (let y = 70; y < 130; y++) for (let x = 50; x < 150; x++) g[y * w + x] = (x + y) % 7 === 0 ? 0 : 255; // textured content
    const b = contentBounds(g, w, h);
    expect(b.y).toBeGreaterThanOrEqual(60);
    expect(b.y + b.h).toBeLessThanOrEqual(140);
    expect(b.x).toBeGreaterThan(30);
  });
});
