/**
 * Builds Excel and PDF files in the browser from a report table or a receipt, then downloads
 * them. The libraries are loaded only when someone downloads, so they never slow the app start.
 * Works the same with the real API and in demo mode, because both hand over the same data.
 */
import type { Alignment, Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import {
  BONUS,
  type ExamRoomState,
  formatINR,
  formatSeconds,
  type ReportCell,
  type ReportColumn,
  type ReportFormat,
  type ReportTable,
  type Receipt,
  type RoomResult,
} from '@kc/shared';
import { attemptStats, perMinute } from './examStats';
import { inWords } from './inWords';

const BRAND = '#075095';
const MUTED = '#64748b';
const LINE = '#e2e8f0';
const INSTITUTE = 'Kshirsagar Classes';

const dayLabel = (d: string) =>
  new Date(d + 'T00:00:00').toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
const isDay = (v: ReportCell): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Text for a cell as shown in the PDF (Excel keeps real numbers and dates). */
function cellText(c: ReportColumn, v: ReportCell): string {
  if (v === null || v === undefined || v === '') return c.type === 'text' ? '' : '–';
  if (typeof v === 'number') {
    if (c.type === 'money') return formatINR(v);
    if (c.type === 'pct') return `${v}%`;
    return v.toLocaleString('en-IN');
  }
  if (c.type === 'date' && isDay(v)) return dayLabel(v);
  return v;
}

/** "fee-collection-2026-12-15.xlsx" */
const fileName = (t: ReportTable, ext: string) =>
  `${t.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${new Date().toLocaleDateString('en-CA')}.${ext}`;

/** A finished file: `url` stays valid so the screen can offer a plain Download link too. */
export interface SavedFile {
  url: string;
  name: string;
}

/**
 * Starts the browser download. Some browsers (Safari especially) skip or ask about a download
 * that starts a while after the click, so screens also show the file as a normal link.
 */
export function saveFile(f: SavedFile) {
  const a = document.createElement('a');
  a.href = f.url;
  a.download = f.name;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 1000);
}

function save(blob: Blob, name: string): SavedFile {
  const f = { url: URL.createObjectURL(blob), name };
  saveFile(f);
  // Keep it for the Download link; freed after 30 minutes.
  setTimeout(() => URL.revokeObjectURL(f.url), 30 * 60_000);
  return f;
}

/** Loads the Excel/PDF code ahead of a click, so the download starts right after it. */
export function warmUpFiles() {
  void import('exceljs').catch(() => {});
  void pdfMake().catch(() => {});
  void logo();
}

/* ------------------------------------------------------------------ Excel */

// Indian digit grouping: 1,00,000 and 1,00,00,000.
const RUPEE_FMT = '[>=10000000]"₹"##\\,##\\,##\\,##0;[>=100000]"₹"##\\,##\\,##0;"₹"#,##0';

export async function reportToExcel(t: ReportTable): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = INSTITUTE;
  wb.created = new Date(t.generatedAt);
  const ws = wb.addWorksheet(t.title.slice(0, 31), {
    views: [{ state: 'frozen', ySplit: 4 }],
    pageSetup: { orientation: t.columns.length > 6 ? 'landscape' : 'portrait', fitToWidth: 1 },
  });
  const n = t.columns.length;

  ws.addRow([`${INSTITUTE} · ${t.title}`]).font = {
    bold: true,
    size: 14,
    color: { argb: 'FF075095' },
  };
  ws.addRow([t.subtitle]).font = { color: { argb: 'FF64748B' } };
  ws.addRow([`Generated ${stamp(t.generatedAt)}`]).font = { size: 9, color: { argb: 'FF64748B' } };
  [1, 2, 3].forEach((r) => ws.mergeCells(r, 1, r, Math.max(n, 1)));

  const head = ws.addRow(t.columns.map((c) => c.label));
  head.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF075095' } };
    cell.alignment = { vertical: 'middle' };
  });

  const toExcel = (c: ReportColumn, v: ReportCell) => {
    if (v === null || v === undefined) return null;
    if (c.type === 'date' && isDay(v)) return new Date(v + 'T00:00:00Z');
    if (c.type === 'pct' && typeof v === 'number') return v / 100;
    return v;
  };
  for (const r of t.rows) ws.addRow(t.columns.map((c) => toExcel(c, r[c.key] ?? null)));
  if (t.totals) {
    const tr = ws.addRow(t.columns.map((c) => toExcel(c, t.totals?.[c.key] ?? null)));
    tr.font = { bold: true };
    tr.eachCell((cell) => (cell.border = { top: { style: 'thin', color: { argb: 'FF075095' } } }));
  }

  t.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.type === 'money') col.numFmt = RUPEE_FMT;
    if (c.type === 'date') col.numFmt = 'dd mmm yyyy';
    if (c.type === 'pct') col.numFmt = '0%';
    const longest = Math.max(
      c.label.length,
      ...t.rows.slice(0, 500).map((r) => cellText(c, r[c.key] ?? null).length),
    );
    col.width = Math.min(Math.max(longest + 2, 10), 45);
  });
  ws.getColumn(1).width = Math.max(ws.getColumn(1).width ?? 10, 12);
  if (t.rows.length) ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: n } };

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/* ------------------------------------------------------------------ PDF */

let pdfCache: ReturnType<typeof loadPdfMake> | null = null;
const pdfMake = () => (pdfCache ??= loadPdfMake());
async function loadPdfMake() {
  const [{ default: pdf }, { default: vfs }] = await Promise.all([
    import('pdfmake/build/pdfmake'),
    import('pdfmake/build/vfs_fonts'),
  ]);
  pdf.addVirtualFileSystem(vfs);
  return pdf;
}

let logoCache: Promise<string | null> | null = null;
/** The logo as a data URL for the PDF header; the PDF still works without it. */
function logo() {
  logoCache ??= fetch('/logo.png')
    .then((r) => (r.ok ? r.blob() : Promise.reject()))
    .then(
      (b) =>
        new Promise<string>((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result));
          fr.onerror = rej;
          fr.readAsDataURL(b);
        }),
    )
    .catch(() => null);
  return logoCache;
}

const header = (img: string | null, title: string, sub: string): Content => ({
  columns: [
    img ? { image: img, fit: [150, 36] } : { text: INSTITUTE, style: 'brand' },
    {
      stack: [
        { text: title, style: 'title' },
        { text: sub, color: MUTED, fontSize: 9 },
      ],
      alignment: 'right',
    },
  ],
  margin: [0, 0, 0, 12],
});

export async function reportToPdf(t: ReportTable): Promise<Blob> {
  const [pdf, img] = await Promise.all([pdfMake(), logo()]);
  const align = (c: ReportColumn): Alignment =>
    c.type === 'text' || c.type === 'date' ? 'left' : 'right';
  const body: TableCell[][] = [
    t.columns.map((c) => ({
      text: c.label,
      bold: true,
      color: 'white',
      fillColor: BRAND,
      alignment: align(c),
    })),
    ...t.rows.map((r) =>
      t.columns.map((c) => ({
        text: cellText(c, r[c.key] ?? null),
        alignment: align(c),
      })),
    ),
    ...(t.totals
      ? [
          t.columns.map((c) => ({
            text: cellText(c, t.totals?.[c.key] ?? null).replace(/^–$/, ''),
            bold: true,
            alignment: align(c),
          })),
        ]
      : []),
  ];
  const doc: TDocumentDefinitions = {
    pageSize: 'A4',
    pageOrientation: t.columns.length > 6 ? 'landscape' : 'portrait',
    pageMargins: [32, 32, 32, 40],
    info: { title: t.title, author: INSTITUTE },
    defaultStyle: { font: 'Roboto', fontSize: 8.5 },
    styles: {
      title: { fontSize: 15, bold: true, color: BRAND },
      brand: { fontSize: 15, bold: true, color: BRAND },
    },
    content: [
      header(img, t.title, t.subtitle),
      t.rows.length
        ? {
            table: {
              headerRows: 1,
              widths: t.columns.map((c) => (c.type === 'text' ? '*' : 'auto')),
              body,
            },
            layout: {
              hLineWidth: (i) => (i === 0 ? 0 : 0.5),
              vLineWidth: () => 0,
              hLineColor: () => LINE,
              paddingTop: () => 4,
              paddingBottom: () => 4,
            },
          }
        : { text: 'Nothing to show for this range.', color: MUTED, margin: [0, 20, 0, 0] },
    ],
    footer: (page, pages) => ({
      columns: [
        { text: `${INSTITUTE} · generated ${stamp(t.generatedAt)}`, color: MUTED },
        { text: `Page ${page} of ${pages}`, alignment: 'right', color: MUTED },
      ],
      fontSize: 7.5,
      margin: [32, 12, 32, 0],
    }),
  };
  return pdf.createPdf(doc).getBlob();
}

export async function downloadReport(t: ReportTable, format: ReportFormat): Promise<SavedFile> {
  if (format === 'Excel') return save(await reportToExcel(t), fileName(t, 'xlsx'));
  return save(await reportToPdf(t), fileName(t, 'pdf'));
}

/* ------------------------------------------------------------------ receipt PDF */

export async function receiptToPdf(r: Receipt): Promise<Blob> {
  const [pdf, img] = await Promise.all([pdfMake(), logo()]);
  const line = (k: string, v: string, bold = false): Content => ({
    columns: [
      { text: k, color: MUTED },
      { text: v, alignment: 'right', bold },
    ],
    margin: [0, 3, 0, 3],
  });
  const doc: TDocumentDefinitions = {
    pageSize: 'A5',
    pageMargins: [32, 32, 32, 32],
    info: { title: `Receipt ${r.no}`, author: INSTITUTE },
    defaultStyle: { font: 'Roboto', fontSize: 10 },
    styles: { title: { fontSize: 15, bold: true, color: BRAND } },
    watermark: r.voided ? { text: 'VOID', color: '#dc2626', opacity: 0.25, bold: true } : undefined,
    content: [
      header(img, `Fee receipt ${r.no}`, 'JEE & Board coaching'),
      line('Date', dayLabel(r.date)),
      line('Student', r.studentName, true),
      line('Roll no', r.rollNo),
      line('Batch', r.batchName),
      line('Installment', r.installmentLabel),
      line('Payment mode', `${r.mode}${r.reference ? ' · ref ' + r.reference : ''}`),
      {
        table: {
          widths: ['*', 'auto'],
          body: [
            [
              {
                stack: [
                  { text: 'Amount received', bold: true, color: '#0b7a3b' },
                  { text: inWords(r.amount), fontSize: 8, color: '#0b7a3b' },
                ],
              },
              { text: formatINR(r.amount), fontSize: 16, bold: true, color: '#0b7a3b' },
            ],
          ],
        },
        layout: {
          fillColor: () => '#dcfce7',
          hLineWidth: () => 0,
          vLineWidth: () => 0,
          paddingLeft: () => 10,
          paddingRight: () => 10,
          paddingTop: () => 8,
          paddingBottom: () => 8,
        },
        margin: [0, 10, 0, 10],
      },
      line('Total course fee', formatINR(r.totalFee)),
      line('Paid to date', formatINR(r.paidToDate)),
      line('Balance', formatINR(r.totalFee - r.paidToDate), true),
      ...(r.voided
        ? [
            {
              text: `This receipt was voided.${r.voidReason ? ` Reason: ${r.voidReason}` : ''}`,
              color: '#dc2626',
              bold: true,
              margin: [0, 8, 0, 0],
            } as Content,
          ]
        : []),
      {
        columns: [
          { text: 'Computer-generated receipt. No signature required.' },
          { text: 'Received by: Owner', alignment: 'right' },
        ],
        fontSize: 7.5,
        color: MUTED,
        margin: [0, 18, 0, 0],
      },
    ],
  };
  return pdf.createPdf(doc).getBlob();
}

export async function downloadReceiptPdf(r: Receipt): Promise<SavedFile> {
  return save(await receiptToPdf(r), `receipt-${r.no}.pdf`);
}

/* ------------------------------------------------------------------ exam analysis PDF */

/** The analysis of one online test, for the student to share with parents or a mentor. */
export async function downloadExamReport(
  r: RoomResult,
  student: ExamRoomState['student'],
): Promise<SavedFile> {
  const [pdf, img] = await Promise.all([pdfMake(), logo()]);
  const st = attemptStats(r);
  const heading = (text: string): Content => ({
    text,
    bold: true,
    fontSize: 11,
    color: BRAND,
    margin: [0, 14, 0, 5],
  });
  const table = (head: string[], rows: (string | number)[][], widths: string[]): Content => ({
    table: {
      headerRows: 1,
      widths,
      body: [
        head.map((text) => ({ text, bold: true, color: 'white', fillColor: BRAND })),
        ...rows.map((row) => row.map((v) => String(v))),
      ],
    },
    layout: {
      hLineWidth: (i) => (i === 0 ? 0 : 0.5),
      vLineWidth: () => 0,
      hLineColor: () => LINE,
    },
  });
  const doc: TDocumentDefinitions = {
    pageSize: 'A4',
    pageMargins: [32, 32, 32, 40],
    info: { title: `${r.exam.name}: ${student.name}`, author: INSTITUTE },
    defaultStyle: { font: 'Roboto', fontSize: 9 },
    styles: {
      title: { fontSize: 15, bold: true, color: BRAND },
      brand: { fontSize: 15, bold: true, color: BRAND },
    },
    content: [
      header(img, 'Mentor report', `${r.exam.name} · ${dayLabel(r.exam.date)}`),
      { text: student.name, bold: true, fontSize: 13 },
      { text: `${student.rollNo} · ${student.batchName}`, color: MUTED, margin: [0, 2, 0, 10] },
      table(
        ['Score', 'Rank', 'Accuracy', 'Time taken', 'Class average'],
        [
          [
            `${r.marks} / ${r.maxMarks}`,
            `${r.rank} of ${r.of}`,
            `${st.accuracy}%`,
            formatSeconds(st.seconds),
            r.average,
          ],
        ],
        ['*', '*', '*', '*', '*'],
      ),
      { text: st.advice, margin: [0, 8, 0, 0] },
      heading('Score and time'),
      table(
        ['Subject', 'Marks', 'Right', 'Wrong', 'Left', 'Time', 'Marks per minute'],
        r.subjects.map((s) => [
          s.subject,
          `${s.marks} / ${s.maxMarks}`,
          s.correct,
          s.wrong,
          s.skipped,
          formatSeconds(s.seconds),
          perMinute(s),
        ]),
        ['*', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto'],
      ),
      heading('How the test was attempted'),
      {
        text: `In time means within ${formatSeconds(st.ideal)}, the average time for one question.`,
        color: MUTED,
        margin: [0, 0, 0, 5],
      },
      table(['', 'Questions'], st.rows, ['*', 'auto']),
      heading('Every question'),
      table(
        ['No', 'Subject', 'Chapter', 'Answered', 'Right answer', 'Marks', 'Time'],
        r.questions.map((q) => [
          q.no,
          q.subject,
          q.chapter || '–',
          q.given ?? '–',
          q.answer === BONUS ? 'Full marks to all' : q.answer.replaceAll(',', ' or '),
          q.marks > 0 ? `+${q.marks}` : q.marks,
          formatSeconds(q.seconds),
        ]),
        ['auto', 'auto', '*', 'auto', 'auto', 'auto', 'auto'],
      ),
    ],
    footer: (page, pages) => ({
      columns: [
        { text: INSTITUTE, color: MUTED },
        { text: `Page ${page} of ${pages}`, alignment: 'right', color: MUTED },
      ],
      fontSize: 7.5,
      margin: [32, 12, 32, 0],
    }),
  };
  const safe = `${r.exam.name}-${student.rollNo}`.replace(/[^\w-]+/g, '-');
  return save(await pdf.createPdf(doc).getBlob(), `mentor-report-${safe}.pdf`);
}
