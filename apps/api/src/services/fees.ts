import {
  installmentPlanSchema,
  paymentSchema,
  planLimitError,
  voidReason,
  type DueItem,
  type FeeSummary,
  type Ledger,
  type Installment,
  type InstallmentPlanInput,
  type PaymentInput,
  type Receipt,
} from '@kc/shared';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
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
  voidReason: payments.voidReason,
};

/** The batch a payment belongs to: the student's batch on that day, not where they are now. */
export const paymentBatch = sql`coalesce(${payments.batchId}, ${students.batchId})`;

async function receipts(
  db: DbOrTx,
  where: (SQL | undefined)[],
  limit = 20_000,
): Promise<Receipt[]> {
  const rows = await db
    .select(receiptCols)
    .from(payments)
    .innerJoin(students, eq(students.id, payments.studentId))
    .innerJoin(batches, eq(batches.id, paymentBatch))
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
    ...(r.voidedAt ? { voided: true, voidReason: r.voidReason ?? '' } : {}),
  }));
}

/** The list shows the newest ones; search finds the rest. */
export const RECEIPT_LIST_MAX = 500;

export async function listReceipts(db: DbOrTx, actor: Actor | null, q = '') {
  requireOwner(actor);
  const t = q.trim();
  const like = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  return receipts(
    db,
    [
      t
        ? or(
            ilike(payments.receiptNo, like),
            ilike(students.fullName, like),
            ilike(students.rollNo, like),
          )
        : undefined,
    ],
    RECEIPT_LIST_MAX,
  );
}

export async function getReceipt(db: DbOrTx, actor: Actor | null, no: string) {
  requireOwner(actor);
  const [r] = await receipts(db, [sql`lower(${payments.receiptNo}) = lower(${no})`], 1);
  if (!r) throw notFound('Receipt');
  return r;
}

/* ------------------------------------------------------------------ keeping the money right */

/**
 * Every change to a student's money (payment, void, plan edit) takes this lock first, so two
 * changes to one student always run one after the other and never work from old amounts.
 */
export async function lockStudent(tx: DbOrTx, idOrRoll: string) {
  const [s] = await tx
    .select()
    .from(students)
    .where(and(studentKey(idOrRoll), isNull(students.deletedAt)))
    .for('update');
  if (!s) throw notFound('Student');
  return s;
}

const installmentRows = (tx: DbOrTx, studentId: string) =>
  tx
    .select()
    .from(feeInstallments)
    .where(and(eq(feeInstallments.studentId, studentId), isNull(feeInstallments.deletedAt)))
    .orderBy(feeInstallments.seq);

const validPayments = (tx: DbOrTx, studentId: string) =>
  tx
    .select({ id: payments.id, amountPaise: payments.amountPaise })
    .from(payments)
    .where(and(eq(payments.studentId, studentId), isNull(payments.voidedAt)))
    .orderBy(asc(payments.paidOn), asc(payments.createdAt));

/** Spreads payments over installments, earliest installment first. Pure, so it is easy to test. */
export function spread(
  pays: { id: string; amountPaise: number }[],
  insts: { seq: number; amountPaise: number }[],
) {
  const paid = new Map(insts.map((i) => [i.seq, 0]));
  const allocs: { paymentId: string; seq: number; amountPaise: number }[] = [];
  for (const p of pays) {
    let left = p.amountPaise;
    for (const i of insts) {
      if (!left) break;
      const take = Math.min(left, i.amountPaise - paid.get(i.seq)!);
      if (take <= 0) continue;
      paid.set(i.seq, paid.get(i.seq)! + take);
      allocs.push({ paymentId: p.id, seq: i.seq, amountPaise: take });
      left -= take;
    }
    // Never drop a rupee silently: callers check totals first, so this means a bug.
    if (left) throw new Error(`Payment ${p.id} does not fit the installment plan`);
  }
  return { paid, allocs };
}

/** Rebuilds "paid" on every installment from the valid receipts. The student must be locked. */
async function reapplyPayments(tx: DbOrTx, studentId: string) {
  const insts = await installmentRows(tx, studentId);
  const { paid, allocs } = spread(await validPayments(tx, studentId), insts);
  const idBySeq = new Map(insts.map((i) => [i.seq, i.id]));
  if (insts.length)
    await tx.delete(paymentAllocations).where(
      inArray(
        paymentAllocations.installmentId,
        insts.map((i) => i.id),
      ),
    );
  for (const i of insts)
    if (i.paidPaise !== paid.get(i.seq))
      await tx
        .update(feeInstallments)
        .set({ paidPaise: paid.get(i.seq)! })
        .where(eq(feeInstallments.id, i.id));
  if (allocs.length)
    await tx.insert(paymentAllocations).values(
      allocs.map((x) => ({
        paymentId: x.paymentId,
        installmentId: idBySeq.get(x.seq)!,
        amountPaise: x.amountPaise,
      })),
    );
}

/**
 * Compares every student's installments with their receipts. Returns one line per problem;
 * an empty list means the books agree. Used by the tests and by the `check-fees` command.
 */
export async function checkFees(db: DbOrTx): Promise<string[]> {
  const problems: string[] = [];
  const rows = await db.execute<{ roll_no: string; paid: string; received: string }>(sql`
    select s.roll_no,
      coalesce((select sum(paid_paise) from fee_installments i
        where i.student_id = s.id and i.deleted_at is null), 0) as paid,
      coalesce((select sum(amount_paise) from payments p
        where p.student_id = s.id and p.voided_at is null), 0) as received
    from students s`);
  for (const r of rows)
    if (Number(r.paid) !== Number(r.received))
      problems.push(
        `${r.roll_no}: installments show ₹${toRupees(Number(r.paid))} paid, receipts total ₹${toRupees(Number(r.received))}`,
      );
  const insts = await db.execute<{ roll_no: string; seq: number }>(sql`
    select s.roll_no, i.seq from fee_installments i join students s on s.id = i.student_id
    where i.paid_paise <> coalesce((select sum(a.amount_paise) from payment_allocations a
      join payments p on p.id = a.payment_id and p.voided_at is null
      where a.installment_id = i.id), 0)`);
  for (const r of insts)
    problems.push(`${r.roll_no}: installment ${r.seq} does not match its payments`);
  const pays = await db.execute<{ receipt_no: string }>(sql`
    select p.receipt_no from payments p where p.voided_at is null and p.amount_paise <>
      coalesce((select sum(a.amount_paise) from payment_allocations a where a.payment_id = p.id), 0)`);
  for (const r of pays)
    problems.push(`Receipt ${r.receipt_no} is not fully applied to installments`);
  const holes = await db.execute<{ roll_no: string }>(sql`
    select distinct s.roll_no from fee_installments i
      join fee_installments later on later.student_id = i.student_id and later.seq > i.seq
      join students s on s.id = i.student_id
    where i.paid_paise < i.amount_paise and later.paid_paise > 0`);
  for (const r of holes)
    problems.push(`${r.roll_no}: a later installment is paid before an earlier one`);
  return problems;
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

  const paymentId = await db.transaction(async (tx) => {
    const student = await lockStudent(tx, studentIdOrRoll);

    // Checked under the lock, so two copies of the same request cannot both pass.
    if (idempotencyKey) {
      const prior = await tx.query.payments.findFirst({
        where: eq(payments.idempotencyKey, idempotencyKey),
      });
      if (prior) {
        if (
          prior.studentId !== student.id ||
          prior.amountPaise !== toPaise(data.amount) ||
          prior.mode !== modeToDb(data.mode) ||
          prior.paidOn !== data.date
        )
          throw conflict(
            `This form already saved receipt ${prior.receiptNo} for ₹${toRupees(prior.amountPaise).toLocaleString('en-IN')}. Close it and check the ledger before recording again.`,
          );
        return prior.id;
      }
    }

    const insts = await installmentRows(tx, student.id);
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
        batchId: student.batchId,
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
  const why = voidReason.safeParse(reason ?? '');
  if (!why.success) throw invalid({ reason: why.error.issues[0]!.message });
  const id = await db.transaction(async (tx) => {
    const byNo = sql`lower(${payments.receiptNo}) = lower(${no})`;
    const found = await tx.query.payments.findFirst({ where: byNo });
    if (!found) throw notFound('Receipt');
    await lockStudent(tx, found.studentId);
    // Read again under the lock: someone may have voided it a moment ago.
    const p = (await tx.query.payments.findFirst({ where: byNo }))!;
    if (p.voidedAt) throw conflict('This receipt is already void.');
    await tx
      .update(payments)
      .set({ voidedAt: sql`now()`, voidReason: why.data })
      .where(eq(payments.id, p.id));
    // The other payments move up, so the earliest installments are always the paid ones.
    await reapplyPayments(tx, p.studentId);
    await audit(
      tx,
      a,
      'payment.void',
      { type: 'payment', id: p.id },
      {
        before: { voided: false },
        after: { voided: true, reason: why.data },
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
  const left = await loadStudents(db, [ne(students.status, 'active')]);
  const leftInsts = await installmentsFor(
    db,
    left.map((s) => s.id),
  );
  const leftDues = left.flatMap((s) => duesOf(s.id, leftInsts.get(s.id) ?? []));
  const sum = (x: DueItem[]) => x.reduce((a, d) => a + d.amount, 0);
  return {
    overdueTotal: sum(overdue),
    overdueCount: overdue.length,
    overdueStudents: new Set(overdue.map((d) => d.studentId)).size,
    dueSoonTotal: sum(soon),
    dueSoonCount: soon.length,
    collectedMonth: month.total,
    paymentsMonth: month.count,
    outstanding: sum(dues),
    leftOwing: leftDues.reduce((a, d) => a + d.amount, 0),
    leftOwingStudents: new Set(leftDues.map((d) => d.studentId)).size,
  };
}

export async function listDues(
  db: DbOrTx,
  actor: Actor | null,
  tab: string,
  filter: { batchId?: string; q?: string },
): Promise<DueItem[]> {
  requireOwner(actor);
  if (tab === 'paid') {
    // Every valid payment this month, also from students who have left since, so the list
    // always adds up to "Collected this month".
    const t = filter.q?.trim();
    const like = t ? `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%` : null;
    const rs = await receipts(db, [
      isNull(payments.voidedAt),
      gte(payments.paidOn, monthStart(today())),
      filter.batchId ? sql`${paymentBatch} = ${filter.batchId}` : undefined,
      like
        ? sql`(${students.fullName} ilike ${like} or ${students.rollNo} ilike ${like} or exists (
            select 1 from student_guardians sg join guardians g on g.id = sg.guardian_id
            where sg.student_id = ${students.id} and g.phone like ${like}))`
        : undefined,
    ]);
    return rs.map((r) => ({
      studentId: r.studentId,
      studentName: r.studentName,
      batchName: r.batchName,
      installment: r.installmentLabel,
      dueDate: r.date,
      amount: r.amount,
      daysOverdue: 0,
    }));
  }
  const { dues } = await allDues(db, filter);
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

  const studentId = await db.transaction(async (tx) => {
    const student = await lockStudent(tx, idOrRoll);
    const old = await installmentRows(tx, student.id);
    const tooBig = planLimitError(
      plan.map((p) => toRupees(p.amountPaise)),
      old.map((o) => toRupees(o.amountPaise)),
    );
    if (tooBig) throw invalid({ installments: tooBig });
    const paidTotal = (await validPayments(tx, student.id)).reduce((s, p) => s + p.amountPaise, 0);
    const newTotal = plan.reduce((s, p) => s + p.amountPaise, 0);
    if (newTotal < paidTotal)
      throw invalid({
        installments: `The plan totals less than the ₹${toRupees(paidTotal).toLocaleString('en-IN')} already paid`,
      });

    // Write the new plan with nothing paid, then apply the receipts to it.
    if (old.length)
      await tx.delete(paymentAllocations).where(
        inArray(
          paymentAllocations.installmentId,
          old.map((o) => o.id),
        ),
      );
    for (const [n, row] of plan.entries()) {
      const existing = old[n];
      if (existing)
        await tx
          .update(feeInstallments)
          .set({ ...row, seq: n + 1, paidPaise: 0 })
          .where(eq(feeInstallments.id, existing.id));
      else await tx.insert(feeInstallments).values({ ...row, seq: n + 1, studentId: student.id });
    }
    const surplus = old.slice(plan.length);
    if (surplus.length)
      await tx.delete(feeInstallments).where(
        inArray(
          feeInstallments.id,
          surplus.map((o) => o.id),
        ),
      );
    await reapplyPayments(tx, student.id);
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
    return student.id;
  });
  return ledger(db, a, studentId);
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
