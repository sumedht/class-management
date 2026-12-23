import {
  REMINDERS_ENABLED,
  type DashboardData,
  type ParentOverview,
  type WaRecipient,
} from '@kc/shared';
/** Read-mostly screens: dashboard, WhatsApp queue, parent portal. */
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { requireOwner, requireParent, type Actor } from '../lib/auth';
import { monthStart, today } from '../lib/dates';
import { conflict, notFound, parse } from '../lib/errors';
import { absentOn, recentMarks } from './attendance';
import { LOW_ATTENDANCE_PCT, duesOf, installmentsFor, loadStudents, toPublic } from './common';
import {
  allDues,
  collectedSince,
  installmentList,
  monthlyCollections,
  studentReceipts,
} from './fees';
import { loadTests } from './tests';

const { students } = schema;

export async function dashboard(db: DbOrTx, actor: Actor | null): Promise<DashboardData> {
  requireOwner(actor);
  const { list, dues } = await allDues(db);
  const overdue = dues
    .filter((d) => d.daysOverdue > 0)
    .sort((x, y) => y.daysOverdue - x.daysOverdue);
  const avg = list.length ? list.reduce((s, x) => s + x.attendancePct, 0) / list.length : 0;
  return {
    attendancePct: Math.round(avg * 10) / 10,
    activeStudents: list.length,
    collectedMonth: (await collectedSince(db, monthStart(today()))).total,
    overdueTotal: overdue.reduce((s, d) => s + d.amount, 0),
    feeChart: await monthlyCollections(db, 6),
    overdue,
    lowAttendance: list.filter((s) => s.attendancePct < LOW_ATTENDANCE_PCT).map(toPublic),
  };
}

const assertRemindersOn = () => {
  if (!REMINDERS_ENABLED) throw conflict('WhatsApp reminders are paused. No parent is messaged.');
};

const queueSchema = z.object({
  kind: z.enum(['absent', 'fees', 'attendance']),
  ids: z.array(z.string().uuid()).max(500).optional(),
});

/** Parents to message, in order. Owner only, because it contains phone numbers. */
export async function whatsappQueue(
  db: DbOrTx,
  actor: Actor | null,
  input: unknown,
): Promise<WaRecipient[]> {
  requireOwner(actor);
  assertRemindersOn();
  const { kind, ids } = parse(queueSchema, input);
  let list = await loadStudents(db, [
    eq(students.status, 'active'),
    ...(ids?.length ? [inArray(students.id, ids)] : []),
  ]);
  if (!ids?.length) {
    if (kind === 'fees') list = list.filter((s) => s.feeStatus === 'overdue');
    else if (kind === 'attendance') list = list.filter((s) => s.attendancePct < LOW_ATTENDANCE_PCT);
    else {
      const absent = new Set(await absentOn(db));
      list = list.filter((s) => absent.has(s.id));
    }
  }
  const insts = await installmentsFor(
    db,
    list.map((s) => s.id),
  );
  return list.map((s) => ({
    studentId: s.id,
    studentName: s.name,
    rollNo: s.rollNo,
    batchName: s.batchName,
    guardianName: s.guardianName,
    phone: s.parentPhone,
    consent: s.whatsappConsent,
    dueAmount: duesOf(s.id, insts.get(s.id) ?? [])
      .filter((d) => d.daysOverdue > 0)
      .reduce((a, d) => a + d.amount, 0),
    attendancePct: s.attendancePct,
  }));
}

const logSchema = z.object({ studentId: z.string().uuid(), kind: z.string().min(1).max(40) });

/** Records that the owner opened WhatsApp for a parent (the wa.me flow sends nothing itself). */
export async function logWhatsappSend(db: DbOrTx, actor: Actor | null, input: unknown) {
  const a = requireOwner(actor);
  assertRemindersOn();
  const { studentId, kind } = parse(logSchema, input);
  await audit(db, a, 'wa.manual_send', { type: 'student', id: studentId }, { after: { kind } });
  return { studentId, kind, at: new Date().toISOString() };
}

export async function parentOverview(db: DbOrTx, actor: Actor | null): Promise<ParentOverview> {
  const a = requireParent(actor);
  const [s] = await loadStudents(db, [eq(students.id, a.studentId)]);
  if (!s) throw notFound('Student');
  const tests = (await loadTests(db, [eq(schema.tests.batchId, s.batchId)])).map((t) => {
    const own = t.rows.find((r) => r.studentId === s.id);
    const marks = own?.marks ?? null;
    const scored = t.rows.filter((r) => r.marks !== null).map((r) => r.marks as number);
    return {
      id: t.id,
      name: t.name,
      subject: t.subject,
      date: t.date,
      maxMarks: t.maxMarks,
      marks,
      absent: own?.absent ?? false,
      rank: marks === null ? null : scored.filter((m) => m > marks).length + 1,
      of: scored.length,
      avg: scored.length ? scored.reduce((x, y) => x + y, 0) / scored.length : 0,
    };
  });
  return {
    student: s,
    history: await recentMarks(db, s.id, 14),
    installments: await installmentList(db, s.id),
    receipts: await studentReceipts(db, s.id),
    tests,
  };
}
