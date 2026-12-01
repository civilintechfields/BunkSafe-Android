import { describe, expect, it } from 'vitest';
import { buildPdf } from './pdfReport';
import type { ExportInput } from './exportData';

describe('buildPdf', () => {
  it('produces a real multi-section PDF', async () => {
    const input: ExportInput = {
      semesterName: 'Sem 5',
      subjects: [{ id: 's', name: 'Maths', category: 'theory', min_attendance_pct: 75, fos_buffer_pct: 5, slot_weight: 1 }],
      slots: [{ id: 'a', day_of_week: 1, start_time: '09:00', subject_id: 's' }],
      logs: Array.from({ length: 120 }, (_, i) => ({
        id: `l${i}`, subject_id: 's', date: `2026-${String(Math.floor(i / 28) + 8).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
        status: i % 5 === 0 ? ('absent' as const) : ('present' as const),
      })),
      weekdayRules: [], dateOverrides: [],
    };
    const bytes = await buildPdf(input, new Date(2026, 11, 1));
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(5000);
  }, 20000);
});
