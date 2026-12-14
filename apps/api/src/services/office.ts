/** Owner-only office screens: enquiries, staff, expenses, reports. */
import {
  enquirySchema,
  expenseSchema,
  staffSchema,
  type Enquiry,
  type EnquiryInput,
  type Expense,
  type ExpenseInput,
  type FinanceMonth,
  type ReportExport,
  type StaffInput,
  type StaffMember,
} from '@kc/shared';
import { and, between, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { schema, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { hashSecret, newPin, requireOwner, revokeSessions, type Actor } from '../lib/auth';
import { addDays, addMonths, friendlyStamp, monthStart, today } from '../lib/dates';
import { invalid, notFound, parse } from '../lib/errors';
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
      studentName: data.name,
      parentName: data.parentName,
      phone: data.phone,
      courseInterest: data.courseInterest,
      source: data.source,
      nextFollowUp: data.nextFollowUp,
    })
    .returning();
  await audit(db, a, 'enquiry.create', { type: 'enquiry', id: e!.id });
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
        fullName: data.name,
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
  paid: true,
});

export async function financeMonth(db: DbOrTx, actor: Actor | null): Promise<FinanceMonth> {
  requireOwner(actor);
  const from = monthStart(today());
  const to = addDays(addMonths(from, 1), -1);
  const rows = await db
    .select()
    .from(expenses)
    .where(and(isNull(expenses.deletedAt), between(expenses.spentOn, from, to)))
    .orderBy(desc(expenses.spentOn), desc(expenses.createdAt));
  const entries = rows.map(toExpense);
  const collected = (await collectedSince(db, from)).total;
  const salaries = entries.filter((e) => e.category === 'Salary').reduce((s, e) => s + e.amount, 0);
  const other = entries.filter((e) => e.category !== 'Salary').reduce((s, e) => s + e.amount, 0);
  const byCategory = new Map<string, number>();
  entries.forEach((e) => byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount));
  return {
    collected,
    salaries,
    other,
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
  const [e] = await db
    .insert(expenses)
    .values({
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

/** Placeholder until Excel/PDF generation is built (Phase 3): records the request only. */
export async function exportReport(
  db: DbOrTx,
  actor: Actor | null,
  report: unknown,
  format: unknown,
): Promise<ReportExport> {
  const a = requireOwner(actor);
  if (typeof report !== 'string' || !report.trim()) throw invalid({ report: 'Pick a report' });
  if (format !== 'Excel' && format !== 'PDF') throw invalid({ format: 'Pick Excel or PDF' });
  await audit(
    db,
    a,
    'report.export',
    { type: 'report', id: report.slice(0, 80) },
    { after: { format } },
  );
  return { report: report.slice(0, 80), format, createdAt: new Date().toISOString() };
}
