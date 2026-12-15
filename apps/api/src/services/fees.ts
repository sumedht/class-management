import {
  installmentPlanSchema,
  paymentSchema,
  type DueItem,
  type FeeSummary,
  type Ledger,
  type Installment,
  type InstallmentPlanInput,
  type PaymentInput,
  type Receipt,
} from '@kc/shared';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { schema, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { requireOwner, type Actor } from '../lib/auth';
import { addMonths, daysBetween, financialYear, monthStart, today } from '../lib/dates';
import { conflict, invalid, notFound, parse } from '../lib/errors';
import { modeFromDb, modeToDb, toPaise, toRupees } from '../lib/money';
import { duesOf, installmentsFor, loadStudents, studentKey } from './common';

const { payments, paymentAllocations, feeInstallments, students, batches, receiptCounters } =
  schema;

/* ------------------------------------------------------------------ receipts */

const receiptCols = {
  id: payments.id,
  no: payments.receiptNo,
  studentId: payments.studentId,
  studentName: students.fullName,
  rollNo: students.rollNo,
  batchName: batches.name,
  amountPaise: payments.amountPaise,
  mode: payments.mode,
  reference: payments.reference,
  date: payments.paidOn,
  installmentLabel: payments.installmentLabel,
  totalFeePaise: payments.totalFeePaise,
  paidToDatePaise: payments.paidToDatePaise,
  voidedAt: payments.voidedAt,
};

async function receipts(db: DbOrTx, where: (SQL | undefined)[], limit = 200): Promise<Receipt[]> {
  const rows = await db
    .select(receiptCols)
    .from(payments)
    .innerJoin(students, eq(students.id, payments.studentId))
    .innerJoin(batches, eq(batches.id, students.batchId))
    .where(and(...where))
    .orderBy(desc(payments.paidOn), desc(payments.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    no: r.no,
    studentId: r.studentId,
    studentName: r.studentName,
    rollNo: r.rollNo,
    batchName: r.batchName,
    amount: toRupees(r.amountPaise),
    mode: modeFromDb(r.mode),
    reference: r.reference,
    date: r.date,
    installmentLabel: r.installmentLabel,
    totalFee: toRupees(r.totalFeePaise),
    paidToDate: toRupees(r.paidToDatePaise),
    ...(r.voidedAt ? { voided: true } : {}),
  }));
}

export async function listReceipts(db: DbOrTx, actor: Actor | null, q = '') {
  requireOwner(actor);
  const t = q.trim();
  const like = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  return receipts(db, [
    t ? or(ilike(payments.receiptNo, like), ilike(students.fullName, like)) : undefined,
  ]);
}

export async function getReceipt(db: DbOrTx, actor: Actor | null, no: string) {
  requireOwner(actor);
  const [r] = await receipts(db, [sql`lower(${payments.receiptNo}) = lower(${no})`], 1);
  if (!r) throw notFound('Receipt');
  return r;
}

/* ------------------------------------------------------------------ record payment */

async function nextReceiptNo(tx: DbOrTx, day: string) {
  const fy = financialYear(day);
  const [row] = await tx
    .insert(receiptCounters)
    .values({ fy, lastNo: 1 })
    .onConflictDoUpdate({
      target: receiptCounters.fy,
      set: { lastNo: sql`${receiptCounters.lastNo} + 1` },
    })
    .returning({ n: receiptCounters.lastNo });
  // KC-2026-27-0001: no slashes, so it is safe in a URL.
  return `KC-${fy}-${String(row!.n).padStart(4, '0')}`;
}

export async function recordPayment(
  db: DbOrTx,
  actor: Actor | null,
  studentIdOrRoll: string,
  input: PaymentInput,
  idempotencyKey?: string,
): Promise<Receipt> {
  const a = requireOwner(actor);
  const data = parse(paymentSchema, input);
  if (daysBetween(data.date, today()) < 0)
    throw invalid({ date: 'Payment date cannot be in the future' });
  const student = await db.query.students.findFirst({
    where: and(studentKey(studentIdOrRoll), isNull(students.deletedAt)),
  });
  if (!student) throw notFound('Student');

  if (idempotencyKey) {
    const prior = await db.query.payments.findFirst({
      where: eq(payments.idempotencyKey, idempotencyKey),
    });
    if (prior) {
      if (prior.studentId !== student.id)
        throw conflict('This request was already used for another student.');
      return (await receipts(db, [eq(payments.id, prior.id)], 1))[0]!;
    }
  }

  const paymentId = await db.transaction(async (tx) => {
    // Lock this student's installments so two payments cannot allocate the same rupees.
    const insts = await tx
      .select()
      .from(feeInstallments)
      .where(and(eq(feeInstallments.studentId, student.id), isNull(feeInstallments.deletedAt)))
      .orderBy(feeInstallments.seq)
      .for('update');
    const totalPaise = insts.reduce((s, i) => s + i.amountPaise, 0);
    const balance = insts.reduce((s, i) => s + i.amountPaise - i.paidPaise, 0);
    let left = toPaise(data.amount);
    if (left > balance)
      throw invalid({
        amount: `Amount is more than the balance of ₹${toRupees(balance).toLocaleString('en-IN')}`,
      });

    const allocations: { installmentId: string; amountPaise: number; seq: number }[] = [];
    for (const i of insts) {
      if (!left) break;
      const take = Math.min(left, i.amountPaise - i.paidPaise);
      if (take <= 0) continue;
      allocations.push({ installmentId: i.id, amountPaise: take, seq: i.seq });
      left -= take;
    }
    const seqs = allocations.map((x) => x.seq);
    const label =
      seqs.length === 1
        ? `Inst ${seqs[0]} of ${insts.length}`
        : `Inst ${seqs[0]}–${seqs.at(-1)} of ${insts.length}`;

    const [p] = await tx
      .insert(payments)
      .values({
        studentId: student.id,
        amountPaise: toPaise(data.amount),
        mode: modeToDb(data.mode),
        reference: data.reference,
        paidOn: data.date,
        receiptNo: await nextReceiptNo(tx, data.date),
        installmentLabel: label,
        totalFeePaise: totalPaise,
        paidToDatePaise: totalPaise - balance + toPaise(data.amount),
        recordedBy: a.id,
        idempotencyKey: idempotencyKey ?? null,
      })
      .returning({ id: payments.id, receiptNo: payments.receiptNo });
    await tx.insert(paymentAllocations).values(
      allocations.map((x) => ({
        paymentId: p!.id,
        installmentId: x.installmentId,
        amountPaise: x.amountPaise,
      })),
    );
    for (const x of allocations)
      await tx
        .update(feeInstallments)
        .set({ paidPaise: sql`${feeInstallments.paidPaise} + ${x.amountPaise}` })
        .where(eq(feeInstallments.id, x.installmentId));
    await audit(
      tx,
      a,
      'payment.create',
      { type: 'payment', id: p!.id },
      {
        after: {
          receiptNo: p!.receiptNo,
          studentId: student.id,
          amount: data.amount,
          mode: data.mode,
        },
      },
    );
    return p!.id;
  });
  return (await receipts(db, [eq(payments.id, paymentId)], 1))[0]!;
}

export async function voidReceipt(db: DbOrTx, actor: Actor | null, no: string, reason: unknown) {
  const a = requireOwner(actor);
  if (typeof reason !== 'string' || reason.trim().length < 3)
    throw invalid({ reason: 'Give a reason' });
  const id = await db.transaction(async (tx) => {
    const [p] = await tx
      .select()
      .from(payments)
      .where(sql`lower(${payments.receiptNo}) = lower(${no})`)
      .for('update');
    if (!p) throw notFound('Receipt');
    if (p.voidedAt) throw conflict('This receipt is already void.');
    const allocs = await tx
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.paymentId, p.id));
    for (const x of allocs)
      await tx
        .update(feeInstallments)
        .set({ paidPaise: sql`${feeInstallments.paidPaise} - ${x.amountPaise}` })
        .where(eq(feeInstallments.id, x.installmentId));
    await tx
      .update(payments)
      .set({ voidedAt: sql`now()`, voidReason: reason.trim().slice(0, 300) })
      .where(eq(payments.id, p.id));
    await audit(
      tx,
      a,
      'payment.void',
      { type: 'payment', id: p.id },
      {
        before: { voided: false },
        after: { voided: true, reason: reason.trim() },
      },
    );
    return p.id;
  });
  return (await receipts(db, [eq(payments.id, id)], 1))[0]!;
}

/* ------------------------------------------------------------------ dues and summary */

async function collectedSince(db: DbOrTx, from: string) {
  const [r] = await db
    .select({
      total: sql<string>`coalesce(sum(${payments.amountPaise}), 0)`,
      count: sql<number>`count(*)::int`,
    })
    .from(payments)
    .where(and(isNull(payments.voidedAt), gte(payments.paidOn, from)));
  return { total: toRupees(Number(r?.total ?? 0)), count: r?.count ?? 0 };
}

export async function allDues(db: DbOrTx, filter: { batchId?: string; q?: string } = {}) {
  const q = filter.q?.trim();
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%` : null;
  const list = await loadStudents(db, [
    eq(students.status, 'active'),
    ...(filter.batchId ? [eq(students.batchId, filter.batchId)] : []),
    ...(like
      ? [
          sql`(${students.fullName} ilike ${like} or ${students.rollNo} ilike ${like} or ${schema.guardians.phone} like ${like})`,
        ]
      : []),
  ]);
  const insts = await installmentsFor(
    db,
    list.map((s) => s.id),
  );
  const dues: DueItem[] = list.flatMap((s) =>
    duesOf(s.id, insts.get(s.id) ?? []).map((d) => ({
      ...d,
      studentName: s.name,
      batchName: s.batchName,
    })),
  );
  return { list, dues };
}

export async function feeSummary(db: DbOrTx, actor: Actor | null): Promise<FeeSummary> {
  requireOwner(actor);
  const { dues } = await allDues(db);
  const overdue = dues.filter((d) => d.daysOverdue > 0);
  const soon = dues.filter((d) => d.daysOverdue <= 0 && d.daysOverdue >= -7);
  const month = await collectedSince(db, monthStart(today()));
  const sum = (x: DueItem[]) => x.reduce((a, d) => a + d.amount, 0);
  return {
    overdueTotal: sum(overdue),
    overdueCount: overdue.length,
    overdueStudents: new Set(overdue.map((d) => d.studentId)).size,
    dueSoonTotal: sum(soon),
    dueSoonCount: soon.length,
    collectedMonth: month.total,
    paymentsMonth: month.count,
    outstandingYear: sum(dues),
  };
}

export async function listDues(
  db: DbOrTx,
  actor: Actor | null,
  tab: string,
  filter: { batchId?: string; q?: string },
): Promise<DueItem[]> {
  requireOwner(actor);
  const { list, dues } = await allDues(db, filter);
  if (tab === 'paid') {
    const ids = new Set(list.map((s) => s.id));
    const rs = await receipts(db, [
      isNull(payments.voidedAt),
      gte(payments.paidOn, monthStart(today())),
    ]);
    return rs
      .filter((r) => ids.has(r.studentId))
      .map((r) => ({
        studentId: r.studentId,
        studentName: r.studentName,
        batchName: r.batchName,
        installment: r.installmentLabel,
        dueDate: r.date,
        amount: r.amount,
        daysOverdue: 0,
      }));
  }
  const pick =
    tab === 'overdue'
      ? dues.filter((d) => d.daysOverdue > 0)
      : dues.filter((d) => d.daysOverdue <= 0 && d.daysOverdue >= -7);
  return pick.sort((x, y) => y.daysOverdue - x.daysOverdue);
}

export async function ledger(db: DbOrTx, actor: Actor | null, idOrRoll: string): Promise<Ledger> {
  requireOwner(actor);
  const [student] = await loadStudents(db, [studentKey(idOrRoll)]);
  if (!student) throw notFound('Student');
  return {
    student,
    installments: await installmentList(db, student.id),
    receipts: await receipts(db, [eq(payments.studentId, student.id)]),
  };
}

/**
 * Replaces a student's installment plan (due dates and amounts). Every non-void payment is then
 * re-applied to the new plan oldest first, the same way new payments are applied, so "paid"
 * always matches the receipts. Receipts themselves are never changed.
 */
export async function updatePlan(
  db: DbOrTx,
  actor: Actor | null,
  idOrRoll: string,
  input: InstallmentPlanInput,
): Promise<Ledger> {
  const a = requireOwner(actor);
  const data = parse(installmentPlanSchema, input);
  const plan = data.installments
    .map((i) => ({ dueDate: i.dueDate, amountPaise: toPaise(i.amount) }))
    .sort((x, y) => x.dueDate.localeCompare(y.dueDate));
  const student = await db.query.students.findFirst({
    where: and(studentKey(idOrRoll), isNull(students.deletedAt)),
  });
  if (!student) throw notFound('Student');

  await db.transaction(async (tx) => {
    const old = await tx
      .select()
      .from(feeInstallments)
      .where(and(eq(feeInstallments.studentId, student.id), isNull(feeInstallments.deletedAt)))
      .orderBy(feeInstallments.seq)
      .for('update');
    const pays = await tx
      .select({ id: payments.id, amountPaise: payments.amountPaise })
      .from(payments)
      .where(and(eq(payments.studentId, student.id), isNull(payments.voidedAt)))
      .orderBy(asc(payments.paidOn), asc(payments.createdAt));
    const paidTotal = pays.reduce((s, p) => s + p.amountPaise, 0);
    const newTotal = plan.reduce((s, p) => s + p.amountPaise, 0);
    if (newTotal < paidTotal)
      throw invalid({
        installments: `The plan totals less than the ₹${toRupees(paidTotal).toLocaleString('en-IN')} already paid`,
      });

    // Re-apply payments to the new plan, earliest installment first.
    const rows = plan.map((p, i) => ({ ...p, seq: i + 1, paidPaise: 0 }));
    const allocs: { paymentId: string; seq: number; amountPaise: number }[] = [];
    for (const p of pays) {
      let left = p.amountPaise;
      for (const r of rows) {
        if (!left) break;
        const take = Math.min(left, r.amountPaise - r.paidPaise);
        if (take <= 0) continue;
        r.paidPaise += take;
        left -= take;
        allocs.push({ paymentId: p.id, seq: r.seq, amountPaise: take });
      }
    }

    // Rewrite: clear links, reuse existing rows in order, add or remove the difference.
    if (old.length)
      await tx.delete(paymentAllocations).where(
        inArray(
          paymentAllocations.installmentId,
          old.map((o) => o.id),
        ),
      );
    const surplus = old.slice(rows.length);
    if (surplus.length)
      await tx.delete(feeInstallments).where(
        inArray(
          feeInstallments.id,
          surplus.map((o) => o.id),
        ),
      );
    const idBySeq = new Map<number, string>();
    for (const r of rows) {
      const existing = old[r.seq - 1];
      if (existing) {
        await tx
          .update(feeInstallments)
          .set({ dueDate: r.dueDate, amountPaise: r.amountPaise, paidPaise: r.paidPaise })
          .where(eq(feeInstallments.id, existing.id));
        idBySeq.set(r.seq, existing.id);
      } else {
        const [n] = await tx
          .insert(feeInstallments)
          .values({ studentId: student.id, ...r })
          .returning({ id: feeInstallments.id });
        idBySeq.set(r.seq, n!.id);
      }
    }
    if (allocs.length)
      await tx.insert(paymentAllocations).values(
        allocs.map((x) => ({
          paymentId: x.paymentId,
          installmentId: idBySeq.get(x.seq)!,
          amountPaise: x.amountPaise,
        })),
      );
    await audit(
      tx,
      a,
      'fee_plan.update',
      { type: 'student', id: student.id },
      {
        before: old.map((o) => ({ dueDate: o.dueDate, amount: toRupees(o.amountPaise) })),
        after: data.installments,
      },
    );
  });
  return ledger(db, a, student.id);
}

export async function installmentList(db: DbOrTx, studentId: string): Promise<Installment[]> {
  const insts = (await installmentsFor(db, [studentId])).get(studentId) ?? [];
  return insts.map((i) => ({
    no: i.seq,
    amount: toRupees(i.amountPaise),
    dueDate: i.dueDate,
    paid: toRupees(i.paidPaise),
  }));
}

export async function studentReceipts(db: DbOrTx, studentId: string) {
  return receipts(db, [eq(payments.studentId, studentId), isNull(payments.voidedAt)]);
}

/** Collections per month for the last `n` months (dashboard chart). */
export async function monthlyCollections(db: DbOrTx, n = 6) {
  const start = addMonths(monthStart(today()), -(n - 1));
  const rows = await db
    .select({
      month: sql<string>`to_char(${payments.paidOn}, 'YYYY-MM')`,
      total: sql<string>`sum(${payments.amountPaise})`,
    })
    .from(payments)
    .where(and(isNull(payments.voidedAt), gte(payments.paidOn, start)))
    .groupBy(sql`1`);
  const by = new Map(rows.map((r) => [r.month, Number(r.total)]));
  return Array.from({ length: n }, (_, i) => {
    const m = addMonths(start, i).slice(0, 7);
    const name = new Date(m + '-01T00:00:00Z').toLocaleString('en', {
      month: 'short',
      timeZone: 'UTC',
    });
    return {
      month: name[0]!,
      lakh: +(toRupees(by.get(m) ?? 0) / 100_000).toFixed(2),
      current: i === n - 1,
    };
  });
}

export { collectedSince };
