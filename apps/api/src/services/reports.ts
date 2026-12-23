/**
 * Owner-only reports. Each one is returned as a plain table (columns + rows); the web app turns
 * the table into the Excel or PDF file, so the same file code serves the real API and demo mode.
 */
import {
  type Paged,
  type ReportExport,
  REPORTS,
  REPORT_KEYS,
  reportQuerySchema,
  type ReportColumn,
  type ReportKey,
  type ReportQuery,
  type ReportTable,
} from '@kc/shared';
import { and, asc, between, desc, eq, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { schema, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { requireOwner, type Actor } from '../lib/auth';
import { addMonths, daysBetween, monthStart, today } from '../lib/dates';
import { invalid, notFound, parse } from '../lib/errors';
import { modeFromDb, toRupees } from '../lib/money';
import { paged } from '../lib/paging';
import { isUuid, loadStudents, LOW_ATTENDANCE_PCT } from './common';
import { paymentBatch } from './fees';
import { loadTests } from './tests';

const { payments, students, batches, feeInstallments, enquiries, expenses } = schema;
const { attendanceMarks: marks, attendanceSessions: sessions } = schema;

type Rows = ReportTable['rows'];
type Built = { columns: ReportColumn[]; rows: Rows; totals?: ReportTable['totals'] };
type Filter = { from: string; to: string; batchId?: string };

const col = (key: string, label: string, type: ReportColumn['type'] = 'text'): ReportColumn => ({
  key,
  label,
  type,
});
const sum = (rows: Rows, key: string) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0);
const MAX_ROWS = 20_000;

/* ------------------------------------------------------------------ fee collection, receipts */

async function paymentRows(db: DbOrTx, f: Filter, includeVoid: boolean) {
  return db
    .select({
      no: payments.receiptNo,
      date: payments.paidOn,
      student: students.fullName,
      rollNo: students.rollNo,
      batch: batches.name,
      mode: payments.mode,
      reference: payments.reference,
      amountPaise: payments.amountPaise,
      voidedAt: payments.voidedAt,
      voidReason: payments.voidReason,
    })
    .from(payments)
    .innerJoin(students, eq(students.id, payments.studentId))
    .innerJoin(batches, eq(batches.id, paymentBatch))
    .where(
      and(
        between(payments.paidOn, f.from, f.to),
        f.batchId ? sql`${paymentBatch} = ${f.batchId}` : undefined,
        includeVoid ? undefined : isNull(payments.voidedAt),
      ),
    )
    .orderBy(asc(payments.paidOn), asc(payments.receiptNo))
    .limit(MAX_ROWS);
}

async function feeCollection(db: DbOrTx, f: Filter): Promise<Built> {
  const rows = (await paymentRows(db, f, false)).map((p) => ({
    date: p.date,
    no: p.no,
    student: p.student,
    rollNo: p.rollNo,
    batch: p.batch,
    mode: modeFromDb(p.mode),
    reference: p.reference,
    amount: toRupees(p.amountPaise),
  }));
  return {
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
}

async function receiptRegister(db: DbOrTx, f: Filter): Promise<Built> {
  const rows = (await paymentRows(db, f, true)).map((p) => ({
    no: p.no,
    date: p.date,
    student: p.student,
    rollNo: p.rollNo,
    mode: modeFromDb(p.mode),
    reference: p.reference,
    amount: toRupees(p.amountPaise),
    status: p.voidedAt ? `VOID: ${p.voidReason ?? ''}`.trim() : 'Valid',
  }));
  return {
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
}

/* ------------------------------------------------------------------ dues */

async function outstandingDues(db: DbOrTx, f: Filter): Promise<Built> {
  const list = await db
    .select({
      student: students.fullName,
      rollNo: students.rollNo,
      batch: batches.name,
      seq: feeInstallments.seq,
      dueDate: feeInstallments.dueDate,
      amountPaise: feeInstallments.amountPaise,
      paidPaise: feeInstallments.paidPaise,
    })
    .from(feeInstallments)
    .innerJoin(students, eq(students.id, feeInstallments.studentId))
    .innerJoin(batches, eq(batches.id, students.batchId))
    .where(
      and(
        isNull(feeInstallments.deletedAt),
        isNull(students.deletedAt),
        eq(students.status, 'active'),
        sql`${feeInstallments.paidPaise} < ${feeInstallments.amountPaise}`,
        lte(feeInstallments.dueDate, f.to),
        f.batchId ? eq(students.batchId, f.batchId) : undefined,
      ),
    )
    .orderBy(asc(feeInstallments.dueDate), asc(students.rollNo))
    .limit(MAX_ROWS);
  const rows = list.map((r) => ({
    student: r.student,
    rollNo: r.rollNo,
    batch: r.batch,
    installment: `Inst ${r.seq}`,
    dueDate: r.dueDate,
    due: toRupees(r.amountPaise - r.paidPaise),
    daysOverdue: Math.max(0, daysBetween(r.dueDate, today())),
  }));
  return {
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
}

/* ------------------------------------------------------------------ attendance */

async function attendanceRegister(db: DbOrTx, f: Filter): Promise<Built> {
  const where: SQL[] = [eq(students.status, 'active')];
  if (f.batchId) where.push(eq(students.batchId, f.batchId));
  const list = await loadStudents(db, where);
  const counts = await db
    .select({
      studentId: marks.studentId,
      present: sql<number>`(count(*) filter (where ${marks.status} = 'present'))::int`,
      late: sql<number>`(count(*) filter (where ${marks.status} = 'late'))::int`,
      absent: sql<number>`(count(*) filter (where ${marks.status} = 'absent'))::int`,
    })
    .from(marks)
    .innerJoin(sessions, eq(sessions.id, marks.sessionId))
    .where(between(sessions.classDate, f.from, f.to))
    .groupBy(marks.studentId);
  const byStudent = new Map(counts.map((c) => [c.studentId, c]));
  const rows = list.map((s) => {
    const c = byStudent.get(s.id);
    const attended = (c?.present ?? 0) + (c?.late ?? 0);
    // Only classes this student was marked in, so joining late or changing batch is not absence.
    const n = attended + (c?.absent ?? 0);
    const pct = n ? Math.round((attended / n) * 100) : null;
    return {
      rollNo: s.rollNo,
      student: s.name,
      batch: s.batchName,
      held: n,
      present: c?.present ?? 0,
      late: c?.late ?? 0,
      absent: c?.absent ?? 0,
      pct,
      flag: pct !== null && pct < LOW_ATTENDANCE_PCT ? `Below ${LOW_ATTENDANCE_PCT}%` : '',
    };
  });
  return {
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
      flag: `${rows.filter((r) => r.flag).length} below ${LOW_ATTENDANCE_PCT}%`,
    },
  };
}

/* ------------------------------------------------------------------ tests */

async function testResults(db: DbOrTx, f: Filter): Promise<Built> {
  const { tests } = schema;
  const list = await loadTests(db, [
    between(tests.testDate, f.from, f.to),
    f.batchId ? eq(tests.batchId, f.batchId) : undefined,
  ]);
  const batchNames = new Map(
    (await db.select({ id: batches.id, name: batches.name }).from(batches)).map((b) => [
      b.id,
      b.name,
    ]),
  );
  const rows: Rows = [];
  for (const t of [...list].reverse()) {
    const scored = t.rows.filter((r) => r.marks !== null).map((r) => r.marks!);
    for (const r of t.rows)
      rows.push({
        date: t.date,
        test: t.name,
        subject: t.subject,
        batch: batchNames.get(t.batchId) ?? '',
        rollNo: r.rollNo,
        student: r.name,
        marks: r.marks ?? (r.absent ? 'Absent' : 'Not entered'),
        max: t.maxMarks,
        rank: r.marks === null ? null : scored.filter((m) => m > r.marks!).length + 1,
      });
  }
  return {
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
    totals: { date: `${list.length} tests` },
  };
}

/* ------------------------------------------------------------------ enquiries */

async function enquiryConversion(db: DbOrTx, f: Filter): Promise<Built> {
  const list = await db
    .select({ source: enquiries.source, stage: enquiries.stage })
    .from(enquiries)
    .where(
      and(
        isNull(enquiries.deletedAt),
        sql`(${enquiries.createdAt} at time zone 'Asia/Kolkata')::date between ${f.from} and ${f.to}`,
      ),
    );
  return enquiryTable(list);
}

/** One row per source plus a total. */
function enquiryTable(list: { source: string; stage: string }[]): Built {
  const sources = [...new Set(list.map((e) => e.source))].sort();
  const row = (label: string, xs: typeof list) => {
    const admitted = xs.filter((e) => e.stage === 'Admitted').length;
    return {
      source: label,
      total: xs.length,
      admitted,
      lost: xs.filter((e) => e.stage === 'Not interested').length,
      open: xs.filter((e) => e.stage !== 'Admitted' && e.stage !== 'Not interested').length,
      rate: xs.length ? Math.round((admitted / xs.length) * 100) : 0,
    };
  };
  const t = row('All sources', list);
  return {
    columns: [
      col('source', 'Source'),
      col('total', 'Enquiries', 'number'),
      col('open', 'Still open', 'number'),
      col('admitted', 'Admitted', 'number'),
      col('lost', 'Not interested', 'number'),
      col('rate', 'Admission rate', 'pct'),
    ],
    rows: sources.map((s) =>
      row(
        s,
        list.filter((e) => e.source === s),
      ),
    ),
    totals: t,
  };
}

/* ------------------------------------------------------------------ profit and loss */

async function profitAndLoss(db: DbOrTx, f: Filter): Promise<Built> {
  const [fees, spent] = await Promise.all([
    db
      .select({
        month: sql<string>`to_char(${payments.paidOn}, 'YYYY-MM')`,
        total: sql<string>`sum(${payments.amountPaise})`,
      })
      .from(payments)
      .where(and(isNull(payments.voidedAt), between(payments.paidOn, f.from, f.to)))
      .groupBy(sql`1`),
    db
      .select({
        month: sql<string>`to_char(${expenses.spentOn}, 'YYYY-MM')`,
        salary: sql<boolean>`${expenses.category} = 'Salary'`,
        total: sql<string>`sum(${expenses.amountPaise})`,
      })
      .from(expenses)
      .where(and(isNull(expenses.deletedAt), between(expenses.spentOn, f.from, f.to)))
      .groupBy(sql`1`, sql`2`),
  ]);
  const months: string[] = [];
  for (let m = monthStart(f.from); m <= f.to && months.length < 120; m = addMonths(m, 1))
    months.push(m.slice(0, 7));
  const fee = new Map(fees.map((r) => [r.month, toRupees(Number(r.total))]));
  const pick = (m: string, salary: boolean) =>
    toRupees(Number(spent.find((r) => r.month === m && r.salary === salary)?.total ?? 0));
  const rows = months.map((m) => {
    const collected = fee.get(m) ?? 0;
    const salaries = pick(m, true);
    const other = pick(m, false);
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
  return {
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
}

/* ------------------------------------------------------------------ student master */

async function studentMaster(db: DbOrTx, f: Filter): Promise<Built> {
  const where: SQL[] = [eq(students.status, 'active')];
  if (f.batchId) where.push(eq(students.batchId, f.batchId));
  const rows = (await loadStudents(db, where)).map((s) => ({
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
  return {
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
}

/* ------------------------------------------------------------------ entry point */

const BUILDERS: Record<ReportKey, (db: DbOrTx, f: Filter) => Promise<Built>> = {
  fees: feeCollection,
  dues: outstandingDues,
  attendance: attendanceRegister,
  tests: testResults,
  enquiries: enquiryConversion,
  pnl: profitAndLoss,
  students: studentMaster,
  receipts: receiptRegister,
};

const dayLabel = (d: string) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** "1 Dec 2026 – 31 Dec 2026 · Class 11 A" */
function reportSubtitle(key: ReportKey, f: Filter, batchName: string | null) {
  const meta = REPORTS[key];
  const parts = [];
  if (meta.byDate)
    parts.push(
      key === 'dues'
        ? `Due on or before ${dayLabel(f.to)}`
        : `${dayLabel(f.from)} – ${dayLabel(f.to)}`,
    );
  else parts.push(`As on ${dayLabel(today())}`);
  if (meta.byBatch) parts.push(batchName ?? 'All batches');
  return parts.join(' · ');
}

export async function buildReport(
  db: DbOrTx,
  actor: Actor | null,
  key: string,
  query: ReportQuery,
): Promise<ReportTable> {
  const a = requireOwner(actor);
  if (!(REPORT_KEYS as readonly string[]).includes(key)) throw notFound('Report');
  const k = key as ReportKey;
  const q = parse(reportQuerySchema, query);
  if (daysBetween(q.from, q.to) > 3660) throw invalid({ from: 'Pick a range of up to 10 years' });
  if (q.format === 'PDF' && !REPORTS[k].pdf)
    throw invalid({ format: 'This report is available as Excel only' });
  let batchName: string | null = null;
  const batchId = REPORTS[k].byBatch && q.batchId ? q.batchId : undefined;
  if (batchId) {
    const b = isUuid(batchId)
      ? await db.query.batches.findFirst({ where: eq(batches.id, batchId) })
      : undefined;
    if (!b) throw notFound('Batch');
    batchName = b.name;
  }
  const f = { from: q.from, to: q.to, batchId };
  const built = await BUILDERS[k](db, f);
  await audit(
    db,
    a,
    'report.export',
    { type: 'report', id: k },
    { after: { ...f, format: q.format } },
  );
  return {
    key: k,
    title: REPORTS[k].name,
    subtitle: reportSubtitle(k, f, batchName),
    ...built,
    generatedAt: new Date().toISOString(),
  };
}

/** One page of the reports exported so far, newest first. Read from the audit log. */
export async function listExports(
  db: DbOrTx,
  actor: Actor | null,
  page?: string,
): Promise<Paged<ReportExport>> {
  requireOwner(actor);
  const { auditLogs: log } = schema;
  const where = and(
    eq(log.entityType, 'report'),
    inArray(log.entityId, [...REPORT_KEYS]),
    eq(log.action, 'report.export'),
  );
  return paged(page, db.$count(log, where), async (limit, offset) => {
    const rows = await db
      .select({ id: log.id, key: log.entityId, at: log.at, after: log.after })
      .from(log)
      .where(where)
      .orderBy(desc(log.id))
      .limit(limit)
      .offset(offset);
    const names = new Map(
      (await db.select({ id: batches.id, name: batches.name }).from(batches)).map((b) => [
        b.id,
        b.name,
      ]),
    );
    return rows.map((r) => {
      const key = r.key as ReportKey;
      const f = r.after as Filter & { format: ReportExport['format'] };
      const batchName = f.batchId ? (names.get(f.batchId) ?? 'Deleted batch') : null;
      return {
        id: r.id,
        key,
        format: f.format,
        from: f.from,
        to: f.to,
        ...(f.batchId ? { batchId: f.batchId } : {}),
        subtitle: reportSubtitle(key, f, batchName),
        at: r.at.toISOString(),
      };
    });
  });
}
