/**
 * DEMO MODE ONLY: builds the report tables from the in-memory sample data, with the same
 * columns as the API (apps/api/src/services/reports.ts), so downloads work on the demo site.
 */
import {
  REPORTS,
  type Installment,
  type ReportColumn,
  type ReportKey,
  type ReportTable,
  type StudentForOwner,
} from '@kc/shared';
import { ApiError } from './errors';
import * as db from './mockData';

type Rows = ReportTable['rows'];
type Built = Pick<ReportTable, 'columns' | 'rows' | 'totals'>;
type Q = { from: string; to: string; batchId?: string; format: 'Excel' | 'PDF' };

const col = (key: string, label: string, type: ReportColumn['type'] = 'text'): ReportColumn => ({
  key,
  label,
  type,
});
const sum = (rows: Rows, key: string) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0);
const inRange = (d: string, q: Q) => d >= q.from && d <= q.to;
const dayLabel = (d: string) =>
  new Date(d + 'T00:00:00').toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

export function buildDemoReport(
  key: ReportKey,
  q: Q,
  installmentsFor: (s: StudentForOwner) => Installment[],
): ReportTable {
  const meta =
    REPORTS[key] ??
    (() => {
      throw new ApiError(404, 'Report not found.');
    })();
  if (q.format === 'PDF' && !meta.pdf)
    throw new ApiError(422, 'This report is available as Excel only');
  const batch = meta.byBatch && q.batchId ? db.batches.find((b) => b.id === q.batchId) : undefined;
  if (meta.byBatch && q.batchId && !batch) throw new ApiError(404, 'Batch not found.');
  const students = db.students.filter(
    (s) => s.status === 'active' && (!batch || s.batchId === batch.id),
  );
  const byId = new Map(students.map((s) => [s.id, s]));
  const receipts = db.receipts.filter((r) => byId.has(r.studentId) && inRange(r.date, q));

  let built: Built;
  switch (key) {
    case 'fees': {
      const rows = receipts
        .filter((r) => !r.voided)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((r) => ({
          date: r.date,
          no: r.no,
          student: r.studentName,
          rollNo: r.rollNo,
          batch: r.batchName,
          mode: r.mode,
          reference: r.reference,
          amount: r.amount,
        }));
      built = {
        columns: [
          col('date', 'Date', 'date'),
          col('no', 'Receipt no'),
          col('student', 'Student'),
          col('rollNo', 'Roll no'),
          col('batch', 'Batch'),
          col('mode', 'Mode'),
          col('reference', 'Reference'),
          col('amount', 'Amount', 'money'),
        ],
        rows,
        totals: { date: `${rows.length} payments`, amount: sum(rows, 'amount') },
      };
      break;
    }
    case 'receipts': {
      const rows = [...receipts]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((r) => ({
          no: r.no,
          date: r.date,
          student: r.studentName,
          rollNo: r.rollNo,
          mode: r.mode,
          reference: r.reference,
          amount: r.amount,
          status: r.voided ? 'VOID' : 'Valid',
        }));
      built = {
        columns: [
          col('no', 'Receipt no'),
          col('date', 'Date', 'date'),
          col('student', 'Student'),
          col('rollNo', 'Roll no'),
          col('mode', 'Mode'),
          col('reference', 'Reference'),
          col('amount', 'Amount', 'money'),
          col('status', 'Status'),
        ],
        rows,
        totals: {
          no: `${rows.length} receipts`,
          amount: sum(
            rows.filter((r) => r.status === 'Valid'),
            'amount',
          ),
          status: 'Valid receipts only',
        },
      };
      break;
    }
    case 'dues': {
      const t = db.iso(db.TODAY);
      const rows = students
        .flatMap((s) =>
          installmentsFor(s)
            .filter((i) => i.paid < i.amount && i.dueDate <= q.to)
            .map((i) => ({
              student: s.name,
              rollNo: s.rollNo,
              batch: s.batchName,
              installment: `Inst ${i.no}`,
              dueDate: i.dueDate,
              due: i.amount - i.paid,
              daysOverdue: Math.max(
                0,
                Math.round((Date.parse(t) - Date.parse(i.dueDate)) / 86_400_000),
              ),
            })),
        )
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      built = {
        columns: [
          col('student', 'Student'),
          col('rollNo', 'Roll no'),
          col('batch', 'Batch'),
          col('installment', 'Installment'),
          col('dueDate', 'Due date', 'date'),
          col('due', 'Amount due', 'money'),
          col('daysOverdue', 'Days overdue', 'number'),
        ],
        rows,
        totals: {
          student: `${new Set(rows.map((r) => r.rollNo)).size} students`,
          due: sum(rows, 'due'),
        },
      };
      break;
    }
    case 'attendance': {
      const rows = students.map((s) => {
        const h = db.attendanceHistory[s.id] ?? [];
        const present = h.filter((m) => m === 'P').length;
        const late = h.filter((m) => m === 'L').length;
        const pct = h.length ? Math.round(((present + late) / h.length) * 100) : null;
        return {
          rollNo: s.rollNo,
          student: s.name,
          batch: s.batchName,
          held: h.length,
          present,
          late,
          absent: h.length - present - late,
          pct,
          flag: pct !== null && pct < 75 ? 'Below 75%' : '',
        };
      });
      built = {
        columns: [
          col('rollNo', 'Roll no'),
          col('student', 'Student'),
          col('batch', 'Batch'),
          col('held', 'Classes held', 'number'),
          col('present', 'Present', 'number'),
          col('late', 'Late', 'number'),
          col('absent', 'Absent', 'number'),
          col('pct', 'Attendance', 'pct'),
          col('flag', 'Flag'),
        ],
        rows,
        totals: {
          rollNo: `${rows.length} students`,
          flag: `${rows.filter((r) => r.flag).length} below 75%`,
        },
      };
      break;
    }
    case 'tests': {
      const tests = db.tests
        .filter((t) => inRange(t.date, q) && (!batch || t.batchId === batch.id))
        .sort((a, b) => a.date.localeCompare(b.date));
      const rows: Rows = tests.flatMap((t) => {
        const scored = t.rows.filter((r) => r.marks !== null).map((r) => r.marks!);
        return t.rows.map((r) => ({
          date: t.date,
          test: t.name,
          subject: t.subject,
          batch: db.batches.find((b) => b.id === t.batchId)?.name ?? '',
          rollNo: r.rollNo,
          student: r.name,
          marks: r.marks ?? (r.absent ? 'Absent' : 'Not entered'),
          max: t.maxMarks,
          rank: r.marks === null ? null : scored.filter((m) => m > r.marks!).length + 1,
        }));
      });
      built = {
        columns: [
          col('date', 'Date', 'date'),
          col('test', 'Test'),
          col('subject', 'Subject'),
          col('batch', 'Batch'),
          col('rollNo', 'Roll no'),
          col('student', 'Student'),
          col('marks', 'Marks', 'number'),
          col('max', 'Out of', 'number'),
          col('rank', 'Rank', 'number'),
        ],
        rows,
        totals: { date: `${tests.length} tests` },
      };
      break;
    }
    case 'enquiries': {
      // Sample enquiries carry no creation date, so the demo counts them all.
      const list = db.enquiries;
      const row = (label: string, xs: typeof list) => {
        const admitted = xs.filter((e) => e.stage === 'Admitted').length;
        return {
          source: label,
          total: xs.length,
          open: xs.filter((e) => e.stage !== 'Admitted' && e.stage !== 'Not interested').length,
          admitted,
          lost: xs.filter((e) => e.stage === 'Not interested').length,
          rate: xs.length ? Math.round((admitted / xs.length) * 100) : 0,
        };
      };
      built = {
        columns: [
          col('source', 'Source'),
          col('total', 'Enquiries', 'number'),
          col('open', 'Still open', 'number'),
          col('admitted', 'Admitted', 'number'),
          col('lost', 'Not interested', 'number'),
          col('rate', 'Admission rate', 'pct'),
        ],
        rows: [...new Set(list.map((e) => e.source))].sort().map((s) =>
          row(
            s,
            list.filter((e) => e.source === s),
          ),
        ),
        totals: row('All sources', list),
      };
      break;
    }
    case 'pnl': {
      const months: string[] = [];
      for (
        let d = new Date(q.from.slice(0, 7) + '-01T00:00:00Z');
        d.toISOString().slice(0, 10) <= q.to && months.length < 120;
        d.setUTCMonth(d.getUTCMonth() + 1)
      )
        months.push(d.toISOString().slice(0, 7));
      const paidRec = db.receipts.filter((r) => !r.voided && inRange(r.date, q));
      const spent = db.expenses.filter((e) => inRange(e.date, q));
      const rows = months.map((m) => {
        const collected = paidRec
          .filter((r) => r.date.startsWith(m))
          .reduce((a, r) => a + r.amount, 0);
        const ofMonth = spent.filter((e) => e.date.startsWith(m));
        const salaries = ofMonth
          .filter((e) => e.category === 'Salary')
          .reduce((a, e) => a + e.amount, 0);
        const other = ofMonth
          .filter((e) => e.category !== 'Salary')
          .reduce((a, e) => a + e.amount, 0);
        return {
          month: new Date(m + '-01T00:00:00Z').toLocaleString('en-IN', {
            month: 'short',
            year: 'numeric',
            timeZone: 'UTC',
          }),
          collected,
          salaries,
          other,
          profit: collected - salaries - other,
        };
      });
      built = {
        columns: [
          col('month', 'Month'),
          col('collected', 'Fees collected', 'money'),
          col('salaries', 'Salaries', 'money'),
          col('other', 'Other expenses', 'money'),
          col('profit', 'Net profit', 'money'),
        ],
        rows,
        totals: {
          month: 'Total',
          collected: sum(rows, 'collected'),
          salaries: sum(rows, 'salaries'),
          other: sum(rows, 'other'),
          profit: sum(rows, 'profit'),
        },
      };
      break;
    }
    case 'students': {
      const rows = students.map((s) => ({
        rollNo: s.rollNo,
        student: s.name,
        batch: s.batchName,
        parent: s.guardianName,
        phone: s.parentPhone,
        whatsapp: s.whatsappConsent ? 'Yes' : 'No',
        totalFee: s.totalFee,
        paid: s.paid,
        balance: s.totalFee - s.paid,
      }));
      built = {
        columns: [
          col('rollNo', 'Roll no'),
          col('student', 'Student'),
          col('batch', 'Batch'),
          col('parent', 'Parent'),
          col('phone', 'Parent phone'),
          col('whatsapp', 'WhatsApp OK'),
          col('totalFee', 'Total fee', 'money'),
          col('paid', 'Paid', 'money'),
          col('balance', 'Balance', 'money'),
        ],
        rows,
        totals: {
          rollNo: `${rows.length} students`,
          totalFee: sum(rows, 'totalFee'),
          paid: sum(rows, 'paid'),
          balance: sum(rows, 'balance'),
        },
      };
      break;
    }
  }

  const parts = [];
  if (!meta.byDate) parts.push(`As on ${dayLabel(db.iso(db.TODAY))}`);
  else if (key === 'dues') parts.push(`Due on or before ${dayLabel(q.to)}`);
  else parts.push(`${dayLabel(q.from)} – ${dayLabel(q.to)}`);
  if (meta.byBatch) parts.push(batch?.name ?? 'All batches');
  return {
    key,
    title: meta.name,
    subtitle: parts.join(' · ') + ' · sample data',
    ...built,
    generatedAt: new Date().toISOString(),
  };
}
