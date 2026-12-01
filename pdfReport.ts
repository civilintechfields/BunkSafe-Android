/** Draws the attendance report. jsPDF is loaded on demand so it never slows down app start. */
import { overallPct, recordRows, summaryRows, type ExportInput } from './exportData';

const GREEN: [number, number, number] = [22, 163, 74];

export async function buildPdf(input: ExportInput, now: Date = new Date()): Promise<Uint8Array> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const autoTable = autoTableMod.default;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();

  doc.setFont('helvetica', 'bold').setFontSize(20).text('BunkSafe attendance report', 40, 52);
  doc.setFont('helvetica', 'normal').setFontSize(11).setTextColor(90);
  doc.text(`${input.semesterName}  |  generated ${now.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`, 40, 72);
  const overall = overallPct(input);
  doc.setTextColor(0).setFontSize(13).setFont('helvetica', 'bold');
  doc.text(`Overall attendance: ${overall === null ? 'no data yet' : `${(Math.round(overall * 10) / 10).toFixed(1)}%`}`, 40, 98);

  const sum = summaryRows(input);
  const fin = (n: number) => (Number.isFinite(n) ? String(n) : 'Unlimited');
  autoTable(doc, {
    startY: 112,
    head: [['Subject', 'Type', 'Attended', 'Held', '%', 'Min %', 'Status', 'Can skip', 'To attend']],
    body: sum.map((r) => [
      r.name, r.category, String(r.attended), String(r.conducted), r.pct === null ? '-' : r.pct.toFixed(1),
      String(r.min), r.status, r.status === 'No data' ? '-' : fin(r.safeSkips), r.needed ? fin(r.needed) : '-',
    ]),
    styles: { fontSize: 9, cellPadding: 4 },
    headStyles: { fillColor: GREEN },
    didParseCell: (h) => {
      if (h.section !== 'body' || h.column.index !== 6) return;
      const v = String(h.cell.raw);
      h.cell.styles.textColor = v === 'Safe' ? [21, 128, 61] : v === 'Below minimum' ? [190, 18, 60] : v === 'Near limit' ? [180, 83, 9] : [100, 100, 100];
      h.cell.styles.fontStyle = 'bold';
    },
  });

  const rows = recordRows(input);
  const y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 112) + 28;
  doc.setFont('helvetica', 'bold').setFontSize(13).text(`Date-wise register (${rows.length} records)`, 40, y);
  autoTable(doc, {
    startY: y + 8,
    head: [['Date', 'Day', 'Time', 'Subject', 'Status', 'Note']],
    body: rows.map((r) => [r.date, r.weekday.slice(0, 3), r.time || (r.extra ? 'Extra' : ''), r.subject, r.status, r.notes]),
    styles: { fontSize: 8.5, cellPadding: 3 },
    headStyles: { fillColor: GREEN },
    didParseCell: (h) => {
      if (h.section !== 'body' || h.column.index !== 4) return;
      const v = String(h.cell.raw);
      h.cell.styles.textColor = v === 'Present' ? [21, 128, 61] : v === 'Absent' ? [190, 18, 60] : v === 'OD' ? [180, 83, 9] : [100, 100, 100];
    },
  });

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i).setFont('helvetica', 'normal').setFontSize(8).setTextColor(130);
    doc.text(`BunkSafe  |  page ${i} of ${pages}`, W / 2, doc.internal.pageSize.getHeight() - 18, { align: 'center' });
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
