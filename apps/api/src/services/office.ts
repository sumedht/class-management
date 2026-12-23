/** Owner-only office screens: enquiries, staff, expenses, reports. */
import {
  enquirySchema,
  fullName,
  enquiryUpdateSchema,
  expensePaySchema,
  expenseSchema,
  staffSchema,
  type Enquiry,
  type EnquiryInput,
  type EnquiryUpdateInput,
  type Expense,
  type ExpenseInput,
  type ExpensePayInput,
  type FinanceMonth,
  type StaffInput,
  type StaffMember,
} from '@kc/shared';
import { and, between, desc, eq, inArray, isNull, lt, ne, or } from 'drizzle-orm';
import { schema, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { hashSecret, newPin, requireOwner, revokeSessions, type Actor } from '../lib/auth';
import { addDays, addMonths, friendlyStamp, monthStart, today } from '../lib/dates';
import { conflict, invalid, notFound, parse } from '../lib/errors';
import { modeFromDb, modeToDb, toPaise, toRupees } from '../lib/money';
import { collectedSince } from './fees';
import { isUuid } from './common';

const { enquiries, staffUsers, teacherBatches, expenses } = schema;

/* ------------------------------------------------------------------ enquiries */

const toEnquiry = (e: typeof enquiries.$inferSelect): Enquiry => ({
  id: e.id,
  name: e.studentName,
  parentName: e.parentName,
  phone: e.phone,
  courseInterest: e.courseInterest,
  source: e.source as Enquiry['source'],
  stage: e.stage as Enquiry['stage'],
  nextFollowUp: e.nextFollowUp,
});

export async function listEnquiries(db: DbOrTx, actor: Actor | null) {
  requireOwner(actor);
  const rows = await db
    .select()
    .from(enquiries)
    .where(isNull(enquiries.deletedAt))
    .orderBy(desc(enquiries.createdAt));
  return rows.map(toEnquiry);
}

export async function getEnquiry(db: DbOrTx, actor: Actor | null, id: string) {
  requireOwner(actor);
  if (!isUuid(id)) throw notFound('Enquiry');
  const e = await db.query.enquiries.findFirst({
    where: and(eq(enquiries.id, id), isNull(enquiries.deletedAt)),
  });
  if (!e) throw notFound('Enquiry');
  return toEnquiry(e);
}

export async function createEnquiry(db: DbOrTx, actor: Actor | null, input: EnquiryInput) {
  const a = requireOwner(actor);
  const data = parse(enquirySchema, input);
  if (data.nextFollowUp < today()) throw invalid({ nextFollowUp: 'Pick today or a later day' });
  const open = await db.query.enquiries.findFirst({
    where: and(
      eq(enquiries.phone, data.phone),
      ne(enquiries.stage, 'Not interested'),
      isNull(enquiries.deletedAt),
    ),
  });
  if (open) throw invalid({ phone: 'An open enquiry with this number already exists' });
  const [e] = await db
    .insert(enquiries)
    .values({
      studentName: fullName(data.firstName, data.surname),
      parentName: fullName(data.parentFirstName, data.parentSurname),
      phone: data.phone,
      courseInterest: data.courseInterest,
      source: data.source,
      nextFollowUp: data.nextFollowUp,
    })
    .returning();
  await audit(db, a, 'enquiry.create', { type: 'enquiry', id: e!.id });
  return toEnquiry(e!);
}

export async function updateEnquiry(
  db: DbOrTx,
  actor: Actor | null,
  id: string,
  input: EnquiryUpdateInput,
) {
  const a = requireOwner(actor);
  const data = parse(enquiryUpdateSchema, input);
  const before = await getEnquiry(db, a, id);
  const closed = data.stage === 'Admitted' || data.stage === 'Not interested';
  if (!closed && data.nextFollowUp !== before.nextFollowUp && data.nextFollowUp < today())
    throw invalid({ nextFollowUp: 'Pick today or a later day' });
  const [e] = await db
    .update(enquiries)
    .set({ stage: data.stage, nextFollowUp: data.nextFollowUp })
    .where(eq(enquiries.id, before.id))
    .returning();
  await audit(
    db,
    a,
    'enquiry.update',
    { type: 'enquiry', id: before.id },
    { before: { stage: before.stage, nextFollowUp: before.nextFollowUp }, after: data },
  );
  return toEnquiry(e!);
}

/* ------------------------------------------------------------------ staff */

async function toStaff(
  db: DbOrTx,
  rows: (typeof staffUsers.$inferSelect)[],
): Promise<StaffMember[]> {
  const links = rows.length
    ? await db
        .select()
        .from(teacherBatches)
        .where(
          inArray(
            teacherBatches.staffUserId,
            rows.map((r) => r.id),
          ),
        )
    : [];
  return rows.map((u) => ({
    id: u.id,
    name: u.fullName,
    mobile: u.phone ?? u.username,
    role: u.title === 'Front desk' ? 'Front desk' : 'Teacher',
    subject: u.subject,
    batchIds: links.filter((l) => l.staffUserId === u.id).map((l) => l.batchId),
    lastSignIn: friendlyStamp(u.lastLoginAt),
    status: u.disabledAt ? 'Revoked' : u.lastLoginAt ? 'Active' : 'Invite pending',
  }));
}

export async function listStaff(db: DbOrTx, actor: Actor | null) {
  requireOwner(actor);
  const rows = await db
    .select()
    .from(staffUsers)
    .where(eq(staffUsers.role, 'teacher'))
    .orderBy(staffUsers.fullName);
  return toStaff(db, rows);
}

async function staffById(db: DbOrTx, id: string) {
  if (!isUuid(id)) throw notFound('Staff member');
  const u = await db.query.staffUsers.findFirst({
    where: and(eq(staffUsers.id, id), eq(staffUsers.role, 'teacher')),
  });
  if (!u) throw notFound('Staff member');
  return u;
}

export async function createStaff(db: DbOrTx, actor: Actor | null, input: StaffInput) {
  const a = requireOwner(actor);
  const data = parse(staffSchema, input);
  const pin = newPin();
  const user = await db.transaction(async (tx) => {
    const exists = await tx.query.staffUsers.findFirst({
      where: eq(staffUsers.username, data.mobile),
    });
    if (exists) throw invalid({ mobile: 'A staff member with this mobile already exists' });
    const [u] = await tx
      .insert(staffUsers)
      .values({
        username: data.mobile,
        fullName: fullName(data.firstName, data.surname),
        phone: data.mobile,
        role: 'teacher',
        title: data.role,
        subject: data.subject,
        passwordHash: await hashSecret(pin),
      })
      .returning();
    await tx
      .insert(teacherBatches)
      .values(data.batchIds.map((batchId) => ({ staffUserId: u!.id, batchId })));
    await audit(
      tx,
      a,
      'staff.create',
      { type: 'staff_user', id: u!.id },
      { after: { batchIds: data.batchIds } },
    );
    return u!;
  });
  return { staff: (await toStaff(db, [user]))[0]!, pin };
}

export async function setStaffStatus(db: DbOrTx, actor: Actor | null, id: string, status: unknown) {
  const a = requireOwner(actor);
  if (status !== 'Active' && status !== 'Revoked')
    throw invalid({ status: 'Choose Active or Revoked' });
  const u = await staffById(db, id);
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(staffUsers)
      .set({ disabledAt: status === 'Revoked' ? new Date() : null })
      .where(eq(staffUsers.id, u.id))
      .returning();
    // Removing access signs them out everywhere at once.
    if (status === 'Revoked') await revokeSessions(tx, 'staff', u.id, 'access removed');
    await audit(tx, a, status === 'Revoked' ? 'staff.disable' : 'staff.enable', {
      type: 'staff_user',
      id: u.id,
    });
    return row!;
  });
  return (await toStaff(db, [updated]))[0]!;
}

export async function resetStaffPin(db: DbOrTx, actor: Actor | null, id: string) {
  const a = requireOwner(actor);
  const u = await staffById(db, id);
  const pin = newPin();
  await db.transaction(async (tx) => {
    await tx
      .update(staffUsers)
      .set({
        passwordHash: await hashSecret(pin),
        mustChangePassword: true,
        failedLogins: 0,
        lockedUntil: null,
      })
      .where(eq(staffUsers.id, u.id));
    await revokeSessions(tx, 'staff', u.id, 'pin reset');
    await audit(tx, a, 'staff.reset_pin', { type: 'staff_user', id: u.id });
  });
  return { pin };
}

/* ------------------------------------------------------------------ finance */

const toExpense = (e: typeof expenses.$inferSelect): Expense => ({
  id: e.id,
  date: e.spentOn,
  description: e.description,
  category: e.category as Expense['category'],
  mode: modeFromDb(e.mode),
  amount: toRupees(e.amountPaise),
  paid: e.paid,
});

export async function financeMonth(db: DbOrTx, actor: Actor | null): Promise<FinanceMonth> {
  requireOwner(actor);
  const from = monthStart(today());
  const to = addDays(addMonths(from, 1), -1);
  const rows = await db
    .select()
    .from(expenses)
    // This month's entries, plus anything still unpaid from earlier months.
    .where(
      and(
        isNull(expenses.deletedAt),
        or(
          between(expenses.spentOn, from, to),
          and(eq(expenses.paid, false), lt(expenses.spentOn, from)),
        ),
      ),
    )
    .orderBy(desc(expenses.paid), desc(expenses.spentOn), desc(expenses.createdAt));
  const entries = rows.map(toExpense);
  // Totals count what belongs to this month (paid or still owed); older unpaid entries are
  // listed so they are not forgotten, and counted only in `unpaid`.
  const inMonth = entries.filter((e) => e.date >= from);
  const collected = (await collectedSince(db, from)).total;
  const sum = (xs: Expense[]) => xs.reduce((s, e) => s + e.amount, 0);
  const salaries = sum(inMonth.filter((e) => e.category === 'Salary'));
  const other = sum(inMonth.filter((e) => e.category !== 'Salary'));
  const byCategory = new Map<string, number>();
  inMonth.forEach((e) => byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount));
  return {
    collected,
    salaries,
    other,
    unpaid: sum(entries.filter((e) => !e.paid)),
    profit: collected - salaries - other,
    byCategory: [...byCategory.entries()]
      .map(([category, amount]) => ({ category, amount }))
      .sort((x, y) => y.amount - x.amount),
    entries,
  };
}

export async function addExpense(db: DbOrTx, actor: Actor | null, input: ExpenseInput) {
  const a = requireOwner(actor);
  const data = parse(expenseSchema, input);
  if (data.date > today()) throw invalid({ date: 'Date cannot be in the future' });
  const [e] = await db
    .insert(expenses)
    .values({
      paid: data.paid,
      spentOn: data.date,
      description: data.description,
      category: data.category,
      mode: modeToDb(data.mode),
      amountPaise: toPaise(data.amount),
      createdBy: a.id,
    })
    .returning();
  await audit(db, a, 'expense.create', { type: 'expense', id: e!.id }, { after: data });
  return toExpense(e!);
}

/** Marks an unpaid entry (for example a pending salary) as paid on a day, by a mode. */
export async function payExpense(
  db: DbOrTx,
  actor: Actor | null,
  id: string,
  input: ExpensePayInput,
) {
  const a = requireOwner(actor);
  const data = parse(expensePaySchema, input);
  if (data.date > today()) throw invalid({ date: 'Date cannot be in the future' });
  if (!isUuid(id)) throw notFound('Entry');
  const e = await db.query.expenses.findFirst({
    where: and(eq(expenses.id, id), isNull(expenses.deletedAt)),
  });
  if (!e) throw notFound('Entry');
  if (e.paid) throw conflict('This entry is already paid.');
  const [row] = await db
    .update(expenses)
    .set({ paid: true, spentOn: data.date, mode: modeToDb(data.mode) })
    .where(eq(expenses.id, e.id))
    .returning();
  await audit(
    db,
    a,
    'expense.pay',
    { type: 'expense', id: e.id },
    { before: { paid: false }, after: data },
  );
  return toExpense(row!);
}
